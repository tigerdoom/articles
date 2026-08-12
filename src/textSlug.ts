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
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, maxLength);
}
