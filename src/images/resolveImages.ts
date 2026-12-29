import * as fs from "node:fs";
import * as path from "node:path";
import { ImageRef, ResolvedImage } from "../types";
import { getConfiguredImageProvider } from "./imageAdapter";

const MEDIA_ROOT = path.join(__dirname, "..", "..", "data", "media");

function extensionFor(contentType: string | null, url: string): string {
  if (contentType?.includes("png")) return "png";
  if (contentType?.includes("webp")) return "webp";
  if (contentType?.includes("jpeg") || contentType?.includes("jpg")) return "jpg";
  const fromUrl = url.split("?")[0].split(".").pop();
  return fromUrl && fromUrl.length <= 4 ? fromUrl : "jpg";
}

/**
 * Resolves each ImageRef to a real, downloaded photo -- or to nothing.
 * Runs once, at article-generation time (called from articleGenerator.ts,
 * same point as the duplicate-content/AI-probability checks), and saves
 * bytes to data/media/<articleId>/ so every later `blg site build` reuses
 * the same local file instead of re-querying the provider. That also
 * means Pexels/Pixabay rate limits and outages can only ever affect
 * generating NEW articles, never rebuilding/redeploying existing ones.
 *
 * Deliberately never throws and never substitutes a placeholder: a
 * provider error, a missing API key, or a query with no good match all
 * produce the same outcome -- that ImageRef is simply absent from the
 * returned array, same "no image is safer than a wrong one" reasoning as
 * the rest of this codebase's fabrication guards.
 */
export async function resolveArticleImages(images: ImageRef[], articleId: string): Promise<ResolvedImage[]> {
  const resolved: ResolvedImage[] = [];

  // getConfiguredImageProvider() throws on a genuinely unrecognized
  // IMAGE_PROVIDER value (e.g. a typo like "pixaby") -- that's the right
  // behavior for that function (fail loudly on a real misconfiguration
  // rather than silently no-op), but this function's own contract is
  // "never throws" (see doc comment above), so a bad env var must degrade
  // to zero images, the same as a search/download failure below, not take
  // down the whole article generation.
  let provider;
  try {
    provider = getConfiguredImageProvider();
  } catch (e) {
    console.error(`[resolveImages] image provider misconfigured, continuing with zero images: ${(e as Error).message}`);
    return resolved;
  }

  for (let i = 0; i < images.length; i++) {
    const ref = images[i];
    try {
      const found = await provider.search(ref.query);
      if (!found) continue;

      const imgRes = await fetch(found.downloadUrl);
      if (!imgRes.ok) throw new Error(`download failed: ${imgRes.status} ${imgRes.statusText}`);
      const bytes = Buffer.from(await imgRes.arrayBuffer());

      const ext = extensionFor(imgRes.headers.get("content-type"), found.downloadUrl);
      const dir = path.join(MEDIA_ROOT, articleId);
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${i}.${ext}`;
      fs.writeFileSync(path.join(dir, filename), bytes);

      resolved.push({
        url: `/images/${articleId}/${filename}`,
        altText: found.altText,
        placement: ref.placement,
        provider: found.provider,
        photographer: found.photographer,
        photographerUrl: found.photographerUrl,
        sourceUrl: found.sourceUrl,
      });
    } catch (e) {
      // Swallow and move on -- see doc comment above. Logged, not thrown:
      // a flaky image fetch must never take down article generation the
      // way it briefly could before safeCheckDuplicateContent() existed
      // (see articleGenerator.ts).
      console.error(`[resolveImages] "${ref.query}" not resolved: ${(e as Error).message}`);
    }
  }

  return resolved;
}

/** Absolute path to the persistent media cache for one article -- used by buildSite.ts to know what to copy. */
export function articleMediaDir(articleId: string): string {
  return path.join(MEDIA_ROOT, articleId);
}
