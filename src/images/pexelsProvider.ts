import { FoundImage, ImageProvider } from "./imageAdapter";

/**
 * https://www.pexels.com/api/ -- free API key, no cost (unlike
 * Copyscape/Originality.ai, nothing here touches the LLM spend budget in
 * usageTracker.ts; there's no dollar figure to guard against). Default
 * rate limit is 200 requests/hour, 20,000/month, which this pipeline is
 * nowhere close to (at most 2 image requests per article generated).
 */
export class PexelsProvider implements ImageProvider {
  name = "pexels";

  async search(query: string): Promise<FoundImage | null> {
    const apiKey = process.env.PEXELS_API_KEY;
    if (!apiKey) return null;

    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`;
    const res = await fetch(url, { headers: { Authorization: apiKey } });
    if (!res.ok) {
      throw new Error(`Pexels search failed: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as {
      photos: Array<{
        src: { large: string; large2x: string };
        alt: string | null;
        photographer: string;
        url: string;
      }>;
    };
    const photo = data.photos?.[0];
    if (!photo) return null;

    return {
      provider: "pexels",
      downloadUrl: photo.src.large,
      // Pexels' `alt` field is frequently empty for less-common searches --
      // fall back to the query itself rather than an empty alt attribute
      // (empty alt text is a real accessibility regression, not a neutral
      // default).
      altText: photo.alt?.trim() || query,
      photographer: photo.photographer,
      sourceUrl: photo.url,
    };
  }
}
