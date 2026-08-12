import { Article, BacklinkCandidate, OrgProfile } from "../types";
import { newId, saveBacklink, getBacklink, listBacklinks, listOrgs } from "../store";

/**
 * Phase 5 — deliberately built last and deliberately more conservative
 * than BLG's own automatic reciprocal-link network (see
 * BLG_Build_Spec.docx Section 5's risk note: large reciprocal networks
 * sit close to what Google calls a link scheme, and a manual-action
 * penalty against a shared network hits every tenant at once).
 *
 * The structural guarantee this module enforces: there is no function
 * anywhere in this file that can set a BacklinkCandidate to "approved".
 * matchCandidates() only ever creates "pending_review" rows. The only way
 * a candidate becomes "approved" is a human calling reviewCandidate()
 * with an explicit decision, and insertApprovedBacklinks() only reads
 * rows that are already "approved". If you're auditing this file for
 * whether it can go live without a person in the loop, the answer should
 * be no — if you find a path that lets it, that's a bug against this
 * module's one job.
 */

/**
 * Suggests candidate link exchanges by matching on industry. Read-only
 * from the network's perspective — every suggestion lands in
 * "pending_review" and nothing is inserted into any article yet.
 */
export function matchCandidates(orgId: string): BacklinkCandidate[] {
  const org = listOrgs().find((o) => o.id === orgId);
  if (!org) throw new Error(`Unknown org: ${orgId}`);

  const sameIndustry = listOrgs().filter((o) => o.id !== orgId && o.industry === org.industry);

  return sameIndustry.map((target) =>
    proposeCandidate(org, target, `learn more about ${target.industry} best practices`, `https://${target.domain}/`)
  );
}

export function proposeCandidate(
  fromOrg: OrgProfile,
  toOrg: OrgProfile,
  anchorText: string,
  targetUrl: string,
  articleId = "unassigned"
): BacklinkCandidate {
  const candidate: BacklinkCandidate = {
    id: newId("backlink"),
    fromOrgId: fromOrg.id,
    toOrgId: toOrg.id,
    articleId,
    anchorText,
    targetUrl,
    status: "pending_review", // the only status a new candidate can have
    createdAt: new Date().toISOString(),
  };
  return saveBacklink(candidate);
}

export type ReviewDecision = "approve" | "reject";

/**
 * The one human-in-the-loop gate for this entire module. There is no
 * "auto-approve" flag, no threshold that bypasses this, and no other
 * function in this file that writes to the `status` field.
 */
export function reviewCandidate(
  candidateId: string,
  decision: ReviewDecision,
  reviewerNotes: string
): BacklinkCandidate {
  const candidate = getBacklink(candidateId);
  if (!candidate) throw new Error(`Unknown backlink candidate: ${candidateId}`);
  if (candidate.status !== "pending_review") {
    throw new Error(
      `Candidate ${candidateId} is already "${candidate.status}" — reviews cannot be replayed or overturned here. Create a fresh candidate if circumstances changed.`
    );
  }

  candidate.status = decision === "approve" ? "approved" : "rejected";
  candidate.reviewerNotes = reviewerNotes;
  candidate.reviewedAt = new Date().toISOString();
  return saveBacklink(candidate);
}

/**
 * Only reads "approved" rows. This is where a link would actually be
 * spliced into a rendered article's body — left unimplemented
 * intentionally (Phase 5 is scaffolding, not a finished feature) but the
 * approved-only read is the point being demonstrated here.
 */
export function getInsertableBacklinks(articleId: string): BacklinkCandidate[] {
  return listBacklinks("approved").filter((b) => b.articleId === articleId);
}

export function listPendingReview(): BacklinkCandidate[] {
  return listBacklinks("pending_review");
}
