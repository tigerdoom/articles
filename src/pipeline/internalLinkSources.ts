import { OrgProfile } from "../types";
import { listArticlesByOrg } from "../store";
import { slugify } from "../textSlug";
import { isMoved } from "../site/movedArticles";

const DEFAULT_ARTICLES_BASE = "https://articles.tricitylabs.com";

/**
 * Build the list of real, existing URLs that the LLM can safely include
 * as internalLinks in a new article draft.
 *
 * Why this exists: QA requires a minimum number of internal links, and
 * an LLM asked to "add 3 internal links" on a brand-new topic (first
 * article in a category, seed content for an empty section) has nowhere
 * to link to and either invents URLs or returns an empty array. Both
 * cases break the autonomous pipeline — invented URLs produce 404s on
 * the live site, empty arrays fail QA.
 *
 * The fix is giving the LLM a real set to pick from:
 *   1. The marketing-site pages crawled during onboarding
 *      (org.internalPages — 6 at most). These were always there; kept
 *      first for continuity with existing behaviour.
 *   2. Other approved/published articles for the same org from the local
 *      store, newest first. For an autonomous run on a never-touched
 *      category, these are the critical additions — the LLM finds its
 *      own prior work and links to that rather than inventing.
 *
 * Capped at `max` (default 15) so the prompt stays manageable; the LLM
 * doesn't need the whole archive, just enough credible targets to pick
 * the 3-5 most topically-relevant ones.
 *
 * Cross-domain links to compliance.tricitylabs.com guides are
 * deliberately NOT included here — those are sister-site links, best
 * authored as outbound references with their own context (handled by
 * the summariser / Path C flow), not stuffed into the internalLinks
 * field where they'd mislead both readers and search engines about
 * site boundaries.
 */
export function buildInternalLinkTargets(org: OrgProfile, max = 15): string[] {
  const base = (process.env.ARTICLES_BASE_URL || DEFAULT_ARTICLES_BASE).replace(/\/$/, "");
  const urls: string[] = [];

  // 1. Onboarding-crawled marketing pages.
  for (const p of org.internalPages.slice(0, 6)) urls.push(p);

  // 2. Previously-approved articles for this org (slug-derived, same as
  //    compliancePublisher.ts derives the sync slug — so links round-trip
  //    to the same URLs the Directory expects).
  const approved = listArticlesByOrg(org.id)
    .filter((a) => a.status === "approved" || a.status === "published")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  for (const a of approved) {
    if (urls.length >= max) break;
    const slug = slugify(a.draft.title, 80);
    if (!slug || isMoved(slug)) continue;
    const url = `${base}/articles/${slug}`;
    if (!urls.includes(url)) urls.push(url);
  }

  return urls.slice(0, max);
}
