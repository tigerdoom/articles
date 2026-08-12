import { NarrativeDocument, NarrativeStatus } from "./types";
import { getVerityDataSource } from "./dataSource";
import {
  computePortfolioInsights,
  computePropertyInsights,
  computeRetrofitProjectInsights,
} from "./insights";
import { renderBoardReport, renderFundingSubmission, renderTenantComms, renderVerifiedCaseStudy } from "./narrativeTemplates";
import { checkGrounding, extractNumbers } from "./groundingCheck";
import { checkIndependenceGuardrail } from "./independenceGuardrail";
import { newId, saveNarrativeDoc, getNarrativeDoc } from "../store";

/**
 * Orchestrates all four Verity narrative document types through the same
 * pipeline shape as the Phase 1 content engine (draft -> automated
 * checks -> human approval), but with a stricter automated gate: every
 * document runs through checkGrounding() against the exact insights
 * object that produced it, and Verified Case Studies additionally run
 * through checkIndependenceGuardrail(). Nothing here can set a document's
 * status to "approved" — that's a separate, explicit human action
 * (see cli.ts `verity approve`), same as Phase 1 articles and Phase 5
 * backlinks.
 */

function decideStatus(groundingPassed: boolean, guardrailPassed: boolean | null): NarrativeStatus {
  if (!groundingPassed) return "grounding_failed";
  if (guardrailPassed === false) return "guardrail_failed";
  return "ready_for_review";
}

export function generateBoardReport(portfolioId: string, start: string, end: string): NarrativeDocument {
  const ds = getVerityDataSource();
  const insights = computePortfolioInsights(ds, portfolioId, start, end);
  const { title, body } = renderBoardReport(insights);
  const grounding = checkGrounding(body, insights);

  const doc: NarrativeDocument = {
    id: newId("narrative"),
    docType: "board_report",
    subjectId: portfolioId,
    title,
    body,
    insightsSnapshot: insights,
    groundingCheck: grounding,
    status: decideStatus(grounding.passed, null),
    createdAt: new Date().toISOString(),
  };
  return saveNarrativeDoc(doc);
}

export function generateFundingSubmission(portfolioId: string, start: string, end: string): NarrativeDocument {
  const ds = getVerityDataSource();
  const insights = computePortfolioInsights(ds, portfolioId, start, end);
  const { title, body } = renderFundingSubmission(insights);
  const grounding = checkGrounding(body, insights);

  const doc: NarrativeDocument = {
    id: newId("narrative"),
    docType: "funding_submission",
    subjectId: portfolioId,
    title,
    body,
    insightsSnapshot: insights,
    groundingCheck: grounding,
    status: decideStatus(grounding.passed, null),
    createdAt: new Date().toISOString(),
  };
  return saveNarrativeDoc(doc);
}

export function generateTenantComms(propertyId: string, start: string, end: string, addressRef: string): NarrativeDocument {
  const ds = getVerityDataSource();
  const insights = computePropertyInsights(ds, propertyId, start, end);
  const { title, body } = renderTenantComms(insights, addressRef);
  const grounding = checkGrounding(body, insights, extractNumbers(addressRef));

  const doc: NarrativeDocument = {
    id: newId("narrative"),
    docType: "tenant_comms",
    subjectId: propertyId,
    title,
    body,
    insightsSnapshot: insights,
    groundingCheck: grounding,
    status: decideStatus(grounding.passed, null),
    createdAt: new Date().toISOString(),
  };
  return saveNarrativeDoc(doc);
}

export function generateVerifiedCaseStudy(projectId: string, addressRef: string): NarrativeDocument {
  const ds = getVerityDataSource();
  const project = ds.getProject(projectId);
  if (!project) throw new Error(`Unknown retrofit project: ${projectId}`);

  const insights = computeRetrofitProjectInsights(ds, project);
  const { title, body } = renderVerifiedCaseStudy(insights, addressRef);
  const grounding = checkGrounding(body, insights, extractNumbers(addressRef));
  const guardrail = checkIndependenceGuardrail(body);

  const doc: NarrativeDocument = {
    id: newId("narrative"),
    docType: "verified_case_study",
    subjectId: projectId,
    title,
    body,
    insightsSnapshot: insights,
    groundingCheck: grounding,
    guardrailCheck: guardrail,
    status: decideStatus(grounding.passed, guardrail.passed),
    createdAt: new Date().toISOString(),
  };
  return saveNarrativeDoc(doc);
}

/**
 * The one human sign-off gate. Refuses anything not already
 * "ready_for_review" — a document that failed grounding or the
 * independence guardrail cannot be approved without first being
 * regenerated (or hand-edited and re-checked) into a passing state.
 */
export function approveNarrativeDoc(id: string): NarrativeDocument {
  const doc = getNarrativeDoc(id);
  if (!doc) throw new Error(`Unknown narrative document: ${id}`);
  if (doc.status !== "ready_for_review") {
    throw new Error(`Refusing to approve: status is "${doc.status}", not "ready_for_review".`);
  }
  doc.status = "approved";
  return saveNarrativeDoc(doc);
}
