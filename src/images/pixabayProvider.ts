import { FoundImage, ImageProvider } from "./imageAdapter";

/**
 * https://pixabay.com/api/docs/ -- free API key, no cost. Pixabay's terms
 * ask API consumers to cache results for at least 24h rather than
 * re-querying live on every request; this pipeline already does much
 * better than that by design (resolveImages.ts downloads the photo once,
 * at article-generation time, into data/media/, and every later site
 * build reuses that local file -- it never calls the API again for the
 * same article).
 */
export class PixabayProvider implements ImageProvider {
  name = "pixabay";

  async search(query: string): Promise<FoundImage | null> {
    const apiKey = process.env.PIXABAY_API_KEY;
    if (!apiKey) return null;

    const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(
      query
    )}&image_type=photo&orientation=horizontal&safesearch=true&per_page=3`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Pixabay search failed: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as {
      hits: Array<{ largeImageURL: string; tags: string; user: string; pageURL: string }>;
    };
    const hit = data.hits?.[0];
    if (!hit) return null;

    return {
      provider: "pixabay",
      downloadUrl: hit.largeImageURL,
      // Pixabay has no dedicated alt-text/description field -- its
      // comma-separated `tags` are the closest honest description
      // available (e.g. "house, damp, mould, wall").
      altText: hit.tags?.trim() || query,
      photographer: hit.user,
      sourceUrl: hit.pageURL,
    };
  }
}
