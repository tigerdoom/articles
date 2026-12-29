/**
 * Single slugification rule used everywhere a piece of text needs to
 * become a URL-safe / anchor-safe string: article URL slugs
 * (site/render.ts), in-page table-of-contents links (pipeline/renderer.ts),
 * and the heading `id` attributes those TOC links point at
 * (site/render.ts). All three MUST produce identical output for identical
 * input, or a TOC link silently points at an anchor that doesn't exist --
 * which is exactly the bug this consolidation fixes (two near-duplicate
 * slugify() functions had drifted into slightly different places, and
 * `marked` doesn't add heading `id`s on its own -- see
 * site/render.ts#addHeadingIds).
 */
export function slugify(text: string, maxLength = Infinity): string {
  const full = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  if (full.length <= maxLength) return full;
  // A plain slice(0, maxLength) here used to cut mid-word whenever a title
  // landed exactly past the limit -- e.g. ".../means-for-la" (chopped out
  // of "...-means-for-landlords"), which reads as a broken/truncated URL
  // to anyone who sees it, not just a shortened one. Instead, back up to
  // the last word (hyphen) boundary at or before the limit, so a long
  // title is shortened by dropping whole trailing words, never a partial
  // one.
  const cut = full.slice(0, maxLength);
  const lastHyphen = cut.lastIndexOf("-");
  return (lastHyphen > 0 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/, "");
}
