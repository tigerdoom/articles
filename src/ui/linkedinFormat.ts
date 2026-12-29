import { marked } from "marked";
import { Article } from "../types";

/**
 * Formats an article for LinkedIn's "Write article" editor -- dashboard
 * tool only, never touches the public static site.
 *
 * Verified directly against LinkedIn's real editor (2026-09-16) before
 * building this, rather than assumed: pasting rich HTML preserves
 * headings/bold/links/bullet-lists correctly, but LinkedIn's own paste
 * handler silently strips any pasted <img>, and a pasted YouTube URL --
 * whether part of a larger paste or alone on its own line -- never
 * auto-embeds, it just becomes a plain link. Neither of those is
 * something a clipboard payload from this app can work around; they're
 * LinkedIn's own editor behavior. So images/videos are pulled OUT of the
 * copied HTML entirely (rather than left in to silently vanish or show as
 * a broken/dead link on paste) and returned separately, for the dashboard
 * to list next to the copy button so they can be added via LinkedIn's own
 * upload button in the right spot.
 */

export interface LinkedInImageRef {
  url: string;
  altText: string;
}

export interface LinkedInVideoRef {
  videoId: string;
  title: string;
  watchUrl: string;
}

export interface LinkedInFormatResult {
  title: string;
  html: string;
  text: string;
  images: LinkedInImageRef[];
  videos: LinkedInVideoRef[];
}

// Base URL images are resolved against -- site-root-relative paths (e.g.
// "/images/article_abc123/0.jpg", see ResolvedImage) only resolve once
// prefixed with wherever the site is actually deployed. Same domain used
// throughout this codebase (deploy.ps1's default, brandConfig.ts).
const DEPLOYED_BASE_URL = "https://articles.tricitylabs.com";

// Matches the exact raw-HTML embed block the dashboard's "Insert video"
// tool writes (see VIDEO_EMBED_RE in app.js) -- kept in sync with that.
const VIDEO_EMBED_RE =
  /<div class="video-embed"><iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/([a-zA-Z0-9_-]{11})" title="([^"]*)"[^>]*><\/iframe><\/div>\n?/g;

// A markdown image, optionally immediately followed by its italic photo-
// credit line (see site/render.ts's renderImage()) -- both stripped
// together so removing the image doesn't leave a dangling, meaningless
// "Photo by X via Y" line behind with nothing above it.
const IMAGE_WITH_CREDIT_RE = /!\[([^\]]*)\]\(([^)]+)\)(?:\n\*Photo[^\n]*\*)?\n?/g;

// The in-page Table of Contents -- every link in it is a "#heading-slug"
// anchor that only resolves on the article's own page (see
// pipeline/renderer.ts / site/render.ts's addHeadingIds). Pasted into
// LinkedIn, those become dead links pointing at nothing, so this section
// is dropped entirely rather than copied over broken.
const TOC_SECTION_RE = /###\s*Table of Contents\n(?:-\s*\[[^\]]*\]\([^)]*\)\n?)+\n?/;

export function formatArticleForLinkedIn(article: Article): LinkedInFormatResult {
  let markdown = article.renderedMarkdown;

  const videos: LinkedInVideoRef[] = [];
  markdown = markdown.replace(VIDEO_EMBED_RE, (_m, videoId: string, title: string) => {
    videos.push({ videoId, title, watchUrl: `https://www.youtube.com/watch?v=${videoId}` });
    return "";
  });

  const images: LinkedInImageRef[] = [];
  markdown = markdown.replace(IMAGE_WITH_CREDIT_RE, (_m, altText: string, url: string) => {
    const absoluteUrl = url.startsWith("http") ? url : `${DEPLOYED_BASE_URL}${url}`;
    images.push({ url: absoluteUrl, altText });
    return "";
  });

  markdown = markdown.replace(TOC_SECTION_RE, "");

  // Reuses the same `marked` instance site/render.ts configures (both
  // load into the same dashboard server process) -- its custom link
  // renderer adds target="_blank"/rel="noopener noreferrer" to every
  // link, which is harmless (arguably a small plus) in clipboard HTML
  // too, so no reason to duplicate a second marked config here.
  const html = marked.parse(markdown, { async: false }) as string;
  const text = markdownToPlainText(markdown);

  return {
    title: article.draft.titleTag || article.draft.title,
    html,
    text,
    images,
    videos,
  };
}

/**
 * Rough plain-text fallback for the text/plain clipboard slot -- only
 * matters if whatever the article gets pasted into doesn't honor
 * text/html (LinkedIn's own editor does, confirmed by testing, so this is
 * mostly a safety net for pasting somewhere else entirely). Not a full
 * markdown parser -- good enough for readable plain text, not byte-exact.
 */
function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/^-\s+/gm, "• ")
    .replace(/^\|.*\|$/gm, "") // table rows -- not worth reconstructing as ASCII for a plain-text fallback
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
