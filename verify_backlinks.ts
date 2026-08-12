/**
 * Manual walkthrough of the Phase 5 editorial-review gate.
 *
 * Run with: npx tsx verify_backlinks.ts
 * (requires at least two orgs already onboarded via `blg onboard`, and an
 * article id from `blg run` / `blg generate` — edit ARTICLE_ID below)
 *
 * What this demonstrates:
 *   1. A freshly proposed backlink candidate always starts pending_review.
 *   2. It is NOT insertable into an article until approved.
 *   3. Once approved, it becomes insertable.
 *   4. A decided candidate cannot be silently re-reviewed/overturned.
 */
import { listOrgs } from "./src/store";
import {
  proposeCandidate,
  reviewCandidate,
  getInsertableBacklinks,
  listPendingReview,
} from "./src/backlinks/backlinkExchange";

const ARTICLE_ID = "article_327c978b8c60"; // replace with a real article id

async function main() {
  const orgs = listOrgs();
  if (orgs.length < 2) {
    console.log("Need at least two onboarded orgs. Run `blg onboard <url>` twice first.");
    return;
  }
  const [a, b] = orgs;

  const candidate = proposeCandidate(a, b, "further reading", `https://${b.domain}/`, ARTICLE_ID);
  console.log("1. Proposed ->", candidate.status);
  console.log("   Pending review queue length:", listPendingReview().length);
  console.log("   Insertable before review:", getInsertableBacklinks(ARTICLE_ID).length, "(expect 0)");

  const approved = reviewCandidate(candidate.id, "approve", "Manually checked — topically relevant, not spammy.");
  console.log("2. Reviewed ->", approved.status);
  console.log("   Insertable after approval:", getInsertableBacklinks(ARTICLE_ID).length, "(expect 1)");

  try {
    reviewCandidate(candidate.id, "reject", "attempting to overturn");
    console.log("   BUG: a decided candidate was re-reviewed — this should never happen.");
  } catch (e) {
    console.log("3. Re-review correctly refused:", (e as Error).message);
  }
}

main();
