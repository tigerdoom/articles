import * as cheerio from "cheerio";
import { OrgProfile } from "../types";
import { newId, saveOrg, findOrgByDomain } from "../store";

const TONE_LEXICON: Record<string, string[]> = {
  medical: ["evidence-based", "clinical", "careful"],
  finance: ["precise", "risk-aware", "professional"],
  housing: ["evidence-based", "independent", "plain-language"],
  saas: ["direct", "practical", "no-fluff"],
  ecommerce: ["friendly", "energetic", "benefit-led"],
  default: ["professional", "clear"],
};

function guessIndustry(text: string): string {
  const t = text.toLowerCase();
  if (/(retrofit|housing|tenant|landlord|epc)/.test(t)) return "housing";
  if (/(invest|portfolio|wealth|asset|fund)/.test(t)) return "finance";
  if (/(clinical|patient|health|dermatolog|diagnos)/.test(t)) return "medical";
  if (/(shop|store|checkout|cart|product)/.test(t)) return "ecommerce";
  if (/(api|platform|dashboard|integrat|saas)/.test(t)) return "saas";
  return "general";
}

/**
 * Phase 1, step 1: crawl & brand extraction.
 *
 * This is a heuristic approximation of what BLG's onboarding step does —
 * good enough to unblock the pipeline, not a substitute for a human
 * reviewing the brand profile before it's used to write copy under a
 * client's name. Network failures fail loudly rather than silently
 * producing a blank profile.
 */
export async function onboardOrg(url: string): Promise<OrgProfile> {
  const domain = new URL(url).hostname;
  const existing = findOrgByDomain(domain);
  if (existing) return existing;

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`Could not fetch ${url}: HTTP ${res.status}`);
  }
  const html = await res.text();
  const $ = cheerio.load(html);

  const title = $("title").first().text().trim() || domain;
  const metaDescription = $('meta[name="description"]').attr("content") || "";
  const bodyText = $("body").text().replace(/\s+/g, " ").slice(0, 5000);

  const hexColors = Array.from(
    new Set((html.match(/#[0-9a-fA-F]{6}\b/g) || []).map((c) => c.toUpperCase()))
  ).slice(0, 5);

  const industry = guessIndustry(`${title} ${metaDescription} ${bodyText}`);
  const toneDescriptors = TONE_LEXICON[industry] || TONE_LEXICON.default;

  const navLinks = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    try {
      const abs = new URL(href, url).toString();
      if (new URL(abs).hostname === domain && abs !== url) navLinks.add(abs);
    } catch {
      /* ignore malformed hrefs */
    }
  });

  const products: string[] = [];
  $("h1, h2, nav a, [class*='product'], [class*='service']").each((_, el) => {
    const t = $(el).text().trim();
    if (t && t.length < 60) products.push(t);
  });

  const org: OrgProfile = {
    id: newId("org"),
    domain,
    name: title.split(/[|\-–·]/)[0].trim() || domain,
    industry,
    brandColors: hexColors,
    toneDescriptors,
    products: Array.from(new Set(products)).slice(0, 8),
    internalPages: Array.from(navLinks).slice(0, 12),
    cmsType: "generic_api",
    createdAt: new Date().toISOString(),
  };

  return saveOrg(org);
}

export interface ManualOrgInput {
  domain: string;
  name: string;
  industry?: string; // omit to auto-classify from a text blob, same heuristic as the crawler
  industryText?: string; // used only if industry is omitted
  toneDescriptors?: string[]; // omit to use the industry's default lexicon
  brandColors?: string[];
  products?: string[];
  internalPages?: string[];
  cmsType?: OrgProfile["cmsType"];
}

/**
 * For sites the crawler can't reach — bot-blocking, auth walls, or (the
 * case that prompted this) a sandboxed environment whose outbound network
 * allowlist doesn't cover the target domain. Same OrgProfile shape and
 * same tone-lexicon/industry-classification logic as onboardOrg(), just
 * fed by a human instead of a fetch(). Still goes through
 * findOrgByDomain() dedup, same as the crawler path.
 *
 * This is not a lower-trust path than the crawler — arguably the
 * opposite, since a human is providing the brand facts directly rather
 * than a regex guessing at them. Use it whenever you already know the
 * answers and don't want to fight a network restriction to get a
 * heuristic guess at the same thing.
 */
export function onboardOrgManual(input: ManualOrgInput): OrgProfile {
  const existing = findOrgByDomain(input.domain);
  if (existing) return existing;

  const industry = input.industry || guessIndustry(input.industryText || input.name);
  const toneDescriptors = input.toneDescriptors || TONE_LEXICON[industry] || TONE_LEXICON.default;

  const org: OrgProfile = {
    id: newId("org"),
    domain: input.domain,
    name: input.name,
    industry,
    brandColors: input.brandColors || [],
    toneDescriptors,
    products: input.products || [],
    internalPages: input.internalPages || [],
    cmsType: input.cmsType || "generic_api",
    createdAt: new Date().toISOString(),
  };

  return saveOrg(org);
}
