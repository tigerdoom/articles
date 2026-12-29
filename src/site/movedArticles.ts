/**
 * Articles that now live somewhere else. They are left out of the site build, their old address gets a
 * permanent redirect, and links to them from other articles point straight at the new page.
 *
 * Key: the article's slug on this site. Value: the full address of the page that replaced it.
 */
export const MOVED_ARTICLES: Record<string, string> = {
  "ahbra-property-standards-a-practical-guide-for-irish-ahbs":
    "https://compliance.tricitylabs.ie/guides/ahbra-standards-approved-housing-bodies",
  "supporting-irish-housing-bodies-a-practical-guide-to-protecting-tenants-and":
    "https://compliance.tricitylabs.ie/guides/approved-housing-bodies-damp-monitoring",
  "b2-or-bust-the-ber-threshold-asset-directors-cant-budget-around-anymore":
    "https://compliance.tricitylabs.ie/guides/ber-b-rating-retrofit-ireland",
};

export const isMoved = (slug: string): boolean => Object.prototype.hasOwnProperty.call(MOVED_ARTICLES, slug);

/** Points links to a moved article at its new address. */
export function relinkMoved(html: string, baseUrl: string): string {
  let out = html;
  for (const [slug, to] of Object.entries(MOVED_ARTICLES)) out = out.split(`${baseUrl}/articles/${slug}`).join(to);
  return out;
}
