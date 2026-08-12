/**
 * Data model for the Verity add-ons: Evidence-to-Narrative and Verified
 * Case Studies.
 *
 * IMPORTANT: this schema is a best-guess placeholder shaped around what
 * tricitylabs.com's own public description of Verity says it measures
 * (indoor temperature, relative humidity, occupancy, energy consumption,
 * inter-room temperature) — it has not been validated against a real
 * Verity data export or API, because none was available in this session.
 * Treat `dataSource.ts` as the one seam to rewire once the real schema
 * is known; nothing else in src/verity should need to change.
 */

export interface Property {
  id: string;
  portfolioId: string;
  addressRef: string; // anonymized reference (e.g. "Property 14, Block C"), never a full address in this prototype
}

export interface Portfolio {
  id: string;
  name: string; // e.g. a housing association or AHB name
  propertyIds: string[];
}

export interface PropertyReading {
  propertyId: string;
  timestamp: string; // ISO 8601
  indoorTempC: number;
  relativeHumidityPct: number;
  occupied: boolean;
  energyKwh?: number;
}

export interface RetrofitProject {
  id: string;
  propertyId: string;
  portfolioId: string;
  contractorName: string;
  interventionSummary: string; // factual, as supplied by the contractor — never editorialized
  preWindow: { start: string; end: string };
  postWindow: { start: string; end: string };
}

// --- Computed insights (the only source of numbers allowed in a narrative) ---

export interface WindowInsights {
  windowLabel: string;
  daysObserved: number;
  avgIndoorTempC: number;
  pctTimeBelow18C: number; // WHO cold-home threshold
  avgHumidityPct: number;
  pctTimeAboveMouldRiskHumidity: number; // >70% RH threshold
  coldAndOccupiedFlagCount: number; // welfare signal: temp<18C while occupied
  totalEnergyKwh: number | null;
}

export interface PropertyInsights {
  propertyId: string;
  window: WindowInsights;
}

export interface RetrofitProjectInsights {
  projectId: string;
  propertyId: string;
  contractorName: string;
  interventionSummary: string;
  pre: WindowInsights;
  post: WindowInsights;
  deltas: {
    avgIndoorTempDeltaC: number;
    pctTimeBelow18CDeltaPts: number; // percentage-point change
    avgHumidityDeltaPct: number;
    energyDeltaPct: number | null;
    coldAndOccupiedFlagDelta: number;
  };
}

export interface PortfolioInsights {
  portfolioId: string;
  portfolioName: string;
  propertiesObserved: number;
  window: { start: string; end: string };
  perProperty: PropertyInsights[];
  atRiskPropertyIds: string[]; // ranked, most at-risk first
  atRiskCount: number; // atRiskPropertyIds.length, materialized so templates never compute a derived count themselves
  avgColdSharePct: number; // mean of pctTimeBelow18C across properties
  totalWelfareFlags: number; // sum of coldAndOccupiedFlagCount across properties
}

// --- Narrative documents ---

export type NarrativeDocType =
  | "board_report"
  | "funding_submission"
  | "tenant_comms"
  | "verified_case_study";

export type NarrativeStatus =
  | "drafted" // template-rendered, not yet checked
  | "grounding_failed" // a number in the text didn't trace to insights — blocked
  | "guardrail_failed" // (case studies only) endorsement language detected — blocked
  | "ready_for_review" // passed all automated checks; still needs a human
  | "approved"; // human sign-off — the only status a document can be sent out under

export interface GroundingCheckResult {
  passed: boolean;
  ungroundedNumbers: string[];
}

export interface GuardrailCheckResult {
  passed: boolean;
  flaggedPhrases: string[];
}

export interface NarrativeDocument {
  id: string;
  docType: NarrativeDocType;
  subjectId: string; // portfolioId, propertyId, or projectId depending on docType
  title: string;
  body: string; // markdown
  insightsSnapshot: unknown; // the exact insights object used, kept for audit
  groundingCheck?: GroundingCheckResult;
  guardrailCheck?: GuardrailCheckResult;
  status: NarrativeStatus;
  createdAt: string;
}
