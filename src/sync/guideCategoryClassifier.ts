import { ArticleDraft } from "../types";
import { generateWithGemini } from "./geminiClient";

/**
 * Classify an article into one of the 15 directory categories used by
 * compliance.tricitylabs.com. Returns the slug exactly as the Directory's
 * CHECK constraint accepts it (20261221000029_guides_category_archive.sql).
 *
 * Why Gemini: this is a short, deterministic "pick one from a list" task.
 * Flash model at low temperature nails it for pennies per call, and
 * putting the classification on a different vendor than Anthropic keeps
 * the Directory sync alive during a Claude outage.
 *
 * Why not just ask the article's own LLM provider: this classifier may
 * run against articles originally drafted by any provider (Anthropic,
 * OpenAI, or a future one), including historical articles with no
 * recorded provider. Decoupling the classifier from the drafter avoids
 * that fan-out.
 */

/**
 * The 15 valid categories, matched exactly against the Directory's
 * content_pages_category_slug_valid CHECK constraint. Order follows
 * src/lib/cross-sell.ts in the Directory repo.
 */
export const GUIDE_CATEGORIES = [
  "gas-and-heating",
  "electrical",
  "fire-safety",
  "energy-and-epc",
  "damp-and-mould",
  "asbestos",
  "water-hygiene",
  "building-surveys",
  "property-maintenance",
  "lift-and-equipment-safety",
  "environmental-health-and-safety",
  "compliance-consultancy",
  "other-property-services",
  "retrofit-and-pas-2035",
  "renewable-energy-and-low-carbon",
] as const;

export type GuideCategorySlug = (typeof GUIDE_CATEGORIES)[number];

/** Human-readable scope hints for the Gemini prompt. Not shown to end users — these only help the classifier distinguish between adjacent categories. */
const CATEGORY_SCOPE: Record<GuideCategorySlug, string> = {
  "gas-and-heating":                  "Gas boilers, heating systems, CO alarms, gas safety certificates, flues, LPG/oil heating",
  electrical:                         "EICRs, fixed-wire testing, consumer units, PAT testing, electrical safety in rented homes",
  "fire-safety":                      "Fire risk assessments, fire alarms, extinguishers, evacuation plans, blocks of flats, Fire Safety Act",
  "energy-and-epc":                   "EPCs, MEES, energy efficiency ratings, SAP, minimum energy standards",
  "damp-and-mould":                   "Damp, mould, condensation, Awaab's Law, HHSRS hazards, tenant health impact",
  asbestos:                           "Asbestos surveys, management plans, duty to manage, licensed removal, CAR 2012",
  "water-hygiene":                    "Legionella risk assessments, water testing, cold/hot water storage, L8",
  "building-surveys":                 "Structural surveys, cladding, higher-risk buildings, Building Safety Act, external wall systems",
  "property-maintenance":             "General landlord repairs and maintenance obligations, response timescales, decent-homes standard",
  "lift-and-equipment-safety":        "LOLER inspections for lifts, lifting equipment, playground equipment in residential blocks",
  "environmental-health-and-safety":  "Radon, ventilation, indoor air quality, overheating, environmental health hazards",
  "compliance-consultancy":           "Multi-discipline compliance audits, overview content, portfolio-wide compliance advice",
  "other-property-services":          "Pest control, grounds maintenance, cleaning, security services, concierge",
  "retrofit-and-pas-2035":            "Retrofit coordination, PAS 2035/2030, whole-house retrofit, insulation programmes, SHDF/WHDS funding",
  "renewable-energy-and-low-carbon":  "Solar PV, heat pumps, batteries, EV charging, low-carbon heating, grid-tied generation",
};

function isValidCategory(value: string): value is GuideCategorySlug {
  return (GUIDE_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Classify `draft` into one of the 15 categories. Uses the article title
 * plus BLUF (the 2-3 sentence opening) as the classifier signal — short,
 * cheap to send, and already carries the article's primary topic signal
 * better than the full 2,400-word body would.
 */
export async function classifyGuideCategory(draft: ArticleDraft): Promise<GuideCategorySlug> {
  const categoryLines = (Object.keys(CATEGORY_SCOPE) as GuideCategorySlug[])
    .map((slug) => `- ${slug}: ${CATEGORY_SCOPE[slug]}`)
    .join("\n");

  const prompt = `You are classifying a UK property-compliance article into one of 15 directory categories.

Article title: ${draft.title}
Opening: ${draft.bluf}

Pick the ONE category slug that best matches this article's primary topic. Reply with the slug ALONE on a single line — no prefix, no explanation, no quotes, no trailing text.

Categories:
${categoryLines}

If the article could plausibly fit several categories, pick the one that matches its primary action or risk. If none is obviously right, pick "other-property-services".`;

  const raw = await generateWithGemini(prompt, { temperature: 0.1, maxOutputTokens: 50 });

  // Defensive parsing: Gemini sometimes wraps a short answer in backticks
  // or prefixes it ("Category: damp-and-mould"). Grab the first
  // kebab-case token that matches one of our 15.
  const tokens = raw.toLowerCase().match(/[a-z][a-z0-9-]*/g) ?? [];
  for (const token of tokens) {
    if (isValidCategory(token)) return token;
  }

  throw new Error(
    `Gemini returned an unrecognised category: ${JSON.stringify(raw).slice(0, 200)}. Expected one of: ${GUIDE_CATEGORIES.join(", ")}.`,
  );
}
