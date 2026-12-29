/**
 * Server-side YouTube video verification for the dashboard's "Insert
 * video" tool (article modal, app.js) -- same "verify, don't trust the
 * input" rule as urlFetchSource.ts and the link-insert tool: a reviewer
 * pastes a YouTube URL, this confirms a real, public, embeddable video
 * actually exists at that URL and returns its real title before anything
 * gets inserted into an article. Never invents a title or thumbnail, and
 * never inserts a video ID that couldn't be confirmed.
 *
 * Done server-side (not a direct browser fetch from app.js) for the same
 * reason /api/reference/fetch-url proxies its fetch server-side: keeps the
 * verification logic in one place regardless of any future CORS policy
 * change on YouTube's side, and matches the one existing external-fetch
 * pattern already in this codebase rather than introducing a second one.
 */
const YOUTUBE_ID_RE =
  /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

export function extractYoutubeId(url: string): string | null {
  const m = url.trim().match(YOUTUBE_ID_RE);
  return m ? m[1] : null;
}

export class YoutubeVideoNotFoundError extends Error {
  constructor(url: string) {
    super(`Couldn't find a real, public YouTube video at "${url}" -- check it's not private/unlisted-restricted and the link is correct.`);
  }
}

export interface FetchedYoutubeVideo {
  videoId: string;
  title: string;
  thumbnailUrl: string;
}

export async function fetchYoutubeOembed(url: string): Promise<FetchedYoutubeVideo> {
  const videoId = extractYoutubeId(url);
  if (!videoId) {
    throw new Error(
      `Doesn't look like a YouTube URL -- expected something like https://www.youtube.com/watch?v=... or https://youtu.be/...`
    );
  }

  // oEmbed against the canonical watch URL (not whatever variant was
  // pasted -- youtu.be/shorts/embed links all normalize to the same
  // video), so this doubles as existence + embeddability confirmation.
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;

  const res = await fetch(oembedUrl);
  if (!res.ok) {
    // oEmbed 404s for private/deleted/nonexistent videos, and for ones
    // with embedding disabled by the uploader -- all cases where inserting
    // it into a published article would just show a broken/blocked player.
    throw new YoutubeVideoNotFoundError(url);
  }
  const data = (await res.json()) as { title?: string; thumbnail_url?: string };
  if (!data.title) throw new YoutubeVideoNotFoundError(url);

  return { videoId, title: data.title, thumbnailUrl: data.thumbnail_url || "" };
}
