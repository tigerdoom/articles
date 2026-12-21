import { getConfiguredImageProvider } from "../images/imageAdapter";
import { GuideCategorySlug } from "./guideCategoryClassifier";

/**
 * Find a topic-relevant hero image URL for a synced guide. Thin wrapper
 * around the existing image-provider adapter (src/images/imageAdapter.ts
 * — Unsplash/Pexels/Pixabay/Noop) so the Directory sync inherits whatever
 * image account is already configured for article generation.
 *
 * Returns the full-size image URL or null:
 *   • If no IMAGE_PROVIDER / stock-photo key is configured → returns
 *     null, and the Directory's frontend falls back to the static
 *     /guides/<category>.jpg.
 *   • If the configured provider errors out → returns null and logs,
 *     never throws. A missing hero on an otherwise-good sync is a worse
 *     outcome than a blocked sync; the static fallback covers it.
 *
 * Query shape is category + article title. The category word anchors the
 * photo to the right subject area; the title adds specificity. Searches
 * are landscape-orientation (handled by the provider — Unsplash already
 * passes orientation=landscape, see unsplashProvider.ts).
 */

/** Human-readable noun phrase per category for photo search. Picked to produce the "generic yet credible stock photo" look the directory already uses on its static /guides/<cat>.jpg heroes. */
const CATEGORY_IMAGE_QUERY: Record<GuideCategorySlug, string> = {
  "gas-and-heating":                  "boiler engineer home",
  electrical:                         "electrician fuse box",
  "fire-safety":                      "fire alarm apartment building",
  "energy-and-epc":                   "energy efficient home",
  "damp-and-mould":                   "damp wall home interior",
  asbestos:                           "asbestos survey property",
  "water-hygiene":                    "tap water residential",
  "building-surveys":                 "building surveyor apartment block",
  "property-maintenance":             "property maintenance tools",
  "lift-and-equipment-safety":        "residential lift interior",
  "environmental-health-and-safety":  "home ventilation air",
  "compliance-consultancy":           "property compliance office",
  "other-property-services":          "property services team",
  "retrofit-and-pas-2035":            "home retrofit insulation",
  "renewable-energy-and-low-carbon":  "solar panels residential roof",
};

export async function findGuideHeroImage(
  categorySlug: GuideCategorySlug,
  articleTitle: string,
): Promise<string | null> {
  const provider = getConfiguredImageProvider();
  if (provider.name === "noop") {
    // No image provider configured — honest null, the frontend will use
    // the static category fallback.
    return null;
  }

  // Query layers: category anchor first, then a few words from the title
  // for specificity. Keep it short — most providers' semantic search
  // degrades beyond ~6 words.
  const categoryQuery = CATEGORY_IMAGE_QUERY[categorySlug];
  const titleWords = articleTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 2)
    .join(" ");

  const query = titleWords ? `${categoryQuery} ${titleWords}` : categoryQuery;

  try {
    const found = await provider.search(query);
    return found?.downloadUrl ?? null;
  } catch (err) {
    console.error(
      `[guideHeroImage] ${provider.name} search failed for "${query}" (non-fatal, falling back to static): ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}
