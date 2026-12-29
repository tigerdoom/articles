/**
 * Real stock-photo lookup for ImageRef requests (see types.ts). Same
 * selection pattern as llm/adapter.ts and qa/originalityAdapter.ts: an
 * explicit override env var wins, otherwise auto-detect from whichever
 * credential is present, falling back to a Noop implementation so the
 * pipeline runs end-to-end with zero external accounts -- an article
 * generated with no image provider configured simply has fewer images in
 * it, never a broken or mislabeled placeholder (see resolveImages.ts).
 *
 * Pexels and Pixabay are free for commercial use with no attribution
 * required (confirmed against their published terms, 2026-08-14):
 * - Pexels: https://www.pexels.com/license/
 * - Pixabay: https://pixabay.com/service/terms/
 * Attribution is still included when available (photographer + source
 * link) as good practice, not because either license requires it.
 *
 * Unsplash is different: its API Terms (https://unsplash.com/api-terms)
 * make attribution and a download-tracking ping mandatory, not optional
 * -- see unsplashProvider.ts's doc comment for exactly what that requires
 * and how it's handled.
 */

export interface FoundImage {
  provider: "pexels" | "pixabay" | "unsplash";
  downloadUrl: string; // full-size (or large) image URL to fetch bytes from
  altText: string; // the provider's own description/tags for the photo -- honest, not the search query
  photographer?: string;
  /** Unsplash only: link to the photographer's Unsplash profile (with required UTM params) -- distinct from `sourceUrl` (the photo's own page), since Unsplash's terms require attributing both separately. Absent for Pexels/Pixabay. */
  photographerUrl?: string;
  sourceUrl?: string; // the photo's page on the provider's site
}

export interface ImageProvider {
  name: string;
  /** Returns the best single match for `query`, or null if none configured / no good match found. Never throws for "no results" -- only for a genuine transport/auth failure, which callers must catch (see resolveImages.ts). */
  search(query: string): Promise<FoundImage | null>;
}

/**
 * IMAGE_PROVIDER, if set, wins outright ("pexels" | "pixabay" | "unsplash" |
 * "none"). Without it, auto-detect: UNSPLASH_ACCESS_KEY first (deeper,
 * more curated photo library -- notably fewer of the odd/off-topic
 * matches Pixabay's weaker semantic search can surface on an ambiguous
 * query), then PEXELS_API_KEY, then PIXABAY_API_KEY. Falls back to a
 * no-op -- exactly like every other optional integration in this
 * codebase, an unconfigured environment is a supported, fully-functional
 * state, not an error state.
 */
export function getConfiguredImageProvider(): ImageProvider {
  const explicit = (process.env.IMAGE_PROVIDER || "").trim().toLowerCase();
  if (explicit === "pexels") {
    const { PexelsProvider } = require("./pexelsProvider");
    return new PexelsProvider();
  }
  if (explicit === "pixabay") {
    const { PixabayProvider } = require("./pixabayProvider");
    return new PixabayProvider();
  }
  if (explicit === "unsplash") {
    const { UnsplashProvider } = require("./unsplashProvider");
    return new UnsplashProvider();
  }
  if (explicit === "none") {
    const { NoopImageProvider } = require("./noopImageProvider");
    return new NoopImageProvider();
  }
  if (explicit) {
    throw new Error(`Unknown IMAGE_PROVIDER "${explicit}". Expected "pexels", "pixabay", "unsplash", or "none".`);
  }

  if (process.env.UNSPLASH_ACCESS_KEY) {
    const { UnsplashProvider } = require("./unsplashProvider");
    return new UnsplashProvider();
  }
  if (process.env.PEXELS_API_KEY) {
    const { PexelsProvider } = require("./pexelsProvider");
    return new PexelsProvider();
  }
  if (process.env.PIXABAY_API_KEY) {
    const { PixabayProvider } = require("./pixabayProvider");
    return new PixabayProvider();
  }
  const { NoopImageProvider } = require("./noopImageProvider");
  return new NoopImageProvider();
}
