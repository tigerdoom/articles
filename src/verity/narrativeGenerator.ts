import { GuardrailCheckResult, NarrativeDocument, NarrativeStatus } from "./types";
import { getVerityDataSource } from "./dataSource";
import {
  computePortfolioInsights,
  computePropertyInsights,
  computeRetrofitProjectInsights,
} from "./insights";
import {
  renderBoardReport,
  renderFundingSubmission,
  renderRiskPrognosis,
  renderTenantComms,
  renderVerifiedCaseStudy,
} from "./narrativeTemplates";
import { checkGrounding, extractNumbers } from "./groundingCheck";
import { checkIndependenceGuardrail } from "./independenceGuardrail";
import { checkRiskOverreachGuardrail } from "./riskOverreachGuardrail";
import { computePropertyRiskTrend, SUSTAINED_RISK_STREAK_THRESHOLD, trailingMonthlyWindows } from "./trend";
import { getConfiguredProvider } from "../llm/adapter";
import { newId, saveNarrativeDoc, getNarrativeDoc } from "../store";

/**
 * Orchestrates all five Verity narrative document types through the same
 * pipeline shape as the Phase 1 content engine (draft -> automated
 * checks -> human approval), but with a stricter automated gate: every
 * document runs through checkGrounding() against the exact insights (or,
 * for Risk Prognoses, trend) object that produced it. Verified Case
 * Studies additionally run through checkIndependenceGuardrail(); Risk
 * Prognoses additionally run through checkPrognosisGuardrails() (below).
 * Nothing here can set a document's status to "approved" — that's a
 * separate, explicit human action (see cli.ts `verity approve`), same as
 * Phase 1 articles and Phase 5 backlinks.
 *
 * Four of these five document types never touch an LLM — every number is
 * computed in insights.ts/trend.ts and templates only interpolate.
 * generateRiskPrognosis() below is the one exception, and even there the
 * LLM is only ever asked to write hedged prose around numbers that were
 * already computed deterministically; it never produces a number itself.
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
 * Runs both prose guardrails relevant to a risk prognosis and merges the
 * result — see independenceGuardrail.ts (no contractor endorsement) and
 * riskOverreachGuardrail.ts (no overstated certainty/diagnosis). Defense
 * in depth: either one failing blocks the document.
 *
 * Deliberately scoped to ONLY the LLM-authored text, not the full
 * rendered document: renderRiskPrognosis()'s own fixed disclaimer
 * legitimately needs to say things like "not a clinical or engineering
 * diagnosis" and describe, by name, the phrases this guardrail rejects
 * ("will cause," "guaranteed") so a reader understands what was checked.
 * Scanning the whole body would make Tricity Labs' own safety copy trip
 * the same filter meant to catch the model overreaching — a
 * self-defeating false positive on every single document, not a rare
 * one. Scanning just the model's own three fields avoids that while
 * still catching the thing this guardrail exists for.
 */
function checkPrognosisGuardrails(llm: { narrative: string; likelyScenariosIfUnaddressed: string[]; keyRiskFactors: string[] }): GuardrailCheckResult {
  const llmText = [llm.narrative, ...llm.likelyScenariosIfUnaddressed, ...llm.keyRiskFactors].join("\n");
  const independence = checkIndependenceGuardrail(llmText);
  const overreach = checkRiskOverreachGuardrail(llmText);
  return {
    passed: independence.passed && overreach.passed,
    flaggedPhrases: [...independence.flaggedPhrases, ...overreach.flaggedPhrases],
  };
}

/**
 * The one place in Verity that calls an LLM. Everything upstream of the
 * LLM call (trailingMonthlyWindows, computePropertyRiskTrend) is the same
 * deterministic, no-training, no-memory computation used everywhere else
 * in this module — a property only reaches the model at all once it has
 * independently been classified as consistently failing
 * (SUSTAINED_RISK_STREAK_THRESHOLD consecutive at-risk months). Below
 * that threshold this returns a fully templated document and never spends
 * a token — most properties, most months, should cost nothing to check.
 *
 * `endIso` is the last day of the most recent window to include (usually
 * "now" or a report's own reporting-window end); `months` controls how
 * far back the trend looks (default 6).
 */
export async function generateRiskPrognosis(
  propertyId: string,
  addressRef: string,
  endIso: string,
  months = 6
): Promise<NarrativeDocument> {
  const ds = getVerityDataSource();
  const boundaries = trailingMonthlyWindows(endIso, months);
  const trend = computePropertyRiskTrend(ds, propertyId, boundaries);

  const sustained = trend.consecutiveFailingWindows >= SUSTAINED_RISK_STREAK_THRESHOLD;
  const llmPrognosis = sustained
    ? await getConfiguredProvider().generateRiskPrognosis({ propertyId, addressRef, trend })
    : null;

  const { title, body } = renderRiskPrognosis(trend, addressRef, llmPrognosis);

  // `trend` (not insightsSnapshot-as-portfolio) is what's passed to the
  // grounding check -- every number in the trend table, plus the streak/
  // direction figures quoted in prose, must trace back to this same
  // object, exactly like every other Verity narrative. SUSTAINED_RISK_
  // STREAK_THRESHOLD is allowed explicitly, same reasoning as groundingCheck.ts's
  // own fixed constants (18/70/40101): it's a fixed policy constant the
  // template quotes verbatim when explaining why no prognosis was drafted,
  // not a number computed from this property's data.
  const grounding = checkGrounding(body, trend, [...extractNumbers(addressRef), String(SUSTAINED_RISK_STREAK_THRESHOLD)]);
  const guardrail = llmPrognosis ? checkPrognosisGuardrails(llmPrognosis) : null;

  const doc: NarrativeDocument = {
    id: newId("narrative"),
    docType: "risk_prognosis",
    subjectId: propertyId,
    title,
    body,
    insightsSnapshot: trend,
    groundingCheck: grounding,
    guardrailCheck: guardrail ?? undefined,
    status: decideStatus(grounding.passed, guardrail ? guardrail.passed : null),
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
