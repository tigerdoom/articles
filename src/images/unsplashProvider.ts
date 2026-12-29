import { FoundImage, ImageProvider } from "./imageAdapter";

/**
 * https://unsplash.com/documentation -- free "Demo" tier API key (50
 * requests/hour; Unsplash reviews and approves apps for a higher-volume
 * "Production" tier once you need it). Unlike Pexels/Pixabay, Unsplash's
 * API Terms (https://unsplash.com/api-terms) make two things mandatory,
 * both handled here rather than left as good-practice extras:
 *
 * 1. Attribution linking BOTH the photographer's Unsplash profile AND
 *    unsplash.com itself, each carrying UTM params identifying this
 *    application -- returned here as `photographerUrl` (profile) and
 *    `sourceUrl` (the photo's own page, also on unsplash.com), and
 *    rendered as real links in the credit line (see renderer.ts).
 * 2. A "download tracking" ping to the photo's own `download_location`
 *    endpoint whenever a photo is actually used (not just returned in a
 *    search result) -- fired here, once, right before returning a match,
 *    since resolveImages.ts always downloads whatever this returns
 *    immediately afterward. Fire-and-forget per Unsplash's own guidance,
 *    but a failure is logged rather than silently swallowed so a real
 *    compliance gap doesn't go unnoticed.
 */
const UTM_PARAMS = "utm_source=tricitylabs_blg&utm_medium=referral";

export class UnsplashProvider implements ImageProvider {
  name = "unsplash";

  async search(query: string): Promise<FoundImage | null> {
    const accessKey = process.env.UNSPLASH_ACCESS_KEY;
    if (!accessKey) return null;

    const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`;
    const res = await fetch(url, { headers: { Authorization: `Client-ID ${accessKey}` } });
    if (!res.ok) {
      throw new Error(`Unsplash search failed: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as {
      results: Array<{
        urls: { regular: string };
        alt_description: string | null;
        description: string | null;
        user: { name: string; links: { html: string } };
        links: { html: string; download_location: string };
      }>;
    };
    const photo = data.results?.[0];
    if (!photo) return null;

    fetch(photo.links.download_location, { headers: { Authorization: `Client-ID ${accessKey}` } }).catch((e) =>
      console.error(`[unsplashProvider] download-tracking ping failed (non-fatal, but a real Unsplash API Terms obligation): ${(e as Error).message}`)
    );

    return {
      provider: "unsplash",
      downloadUrl: photo.urls.regular,
      // Unsplash's alt_description/description are both frequently null --
      // fall back to the query itself rather than an empty alt attribute
      // (same reasoning as pexelsProvider.ts).
      altText: (photo.alt_description || photo.description || query).trim(),
      photographer: photo.user.name,
      photographerUrl: `${photo.user.links.html}?${UTM_PARAMS}`,
      sourceUrl: `${photo.links.html}?${UTM_PARAMS}`,
    };
  }
}
