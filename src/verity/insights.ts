import {
  PortfolioInsights,
  PropertyInsights,
  PropertyReading,
  RetrofitProject,
  RetrofitProjectInsights,
  WindowInsights,
} from "./types";
import { VerityDataSource } from "./dataSource";

const WHO_COLD_THRESHOLD_C = 18;
const MOULD_RISK_HUMIDITY_PCT = 70;

/**
 * This file is the entire reason Evidence-to-Narrative and Verified Case
 * Studies are trustworthy rather than just "AI writes a report": every
 * number that can legally end up in a board paper or a case study is
 * computed here, from raw readings, with no LLM anywhere in the loop.
 * narrativeTemplates.ts is only allowed to interpolate numbers that came
 * from this file — groundingCheck.ts enforces that at generation time.
 */
export function computeWindowInsights(readings: PropertyReading[], windowLabel: string): WindowInsights {
  if (readings.length === 0) {
    return {
      windowLabel,
      daysObserved: 0,
      avgIndoorTempC: NaN,
      pctTimeBelow18C: NaN,
      avgHumidityPct: NaN,
      pctTimeAboveMouldRiskHumidity: NaN,
      coldAndOccupiedFlagCount: 0,
      totalEnergyKwh: null,
    };
  }

  const n = readings.length;
  const avgIndoorTempC = readings.reduce((s, r) => s + r.indoorTempC, 0) / n;
  const avgHumidityPct = readings.reduce((s, r) => s + r.relativeHumidityPct, 0) / n;
  const belowCold = readings.filter((r) => r.indoorTempC < WHO_COLD_THRESHOLD_C).length;
  const aboveMould = readings.filter((r) => r.relativeHumidityPct > MOULD_RISK_HUMIDITY_PCT).length;
  const coldAndOccupied = readings.filter((r) => r.indoorTempC < WHO_COLD_THRESHOLD_C && r.occupied).length;
  const hasEnergy = readings.every((r) => typeof r.energyKwh === "number");
  const totalEnergyKwh = hasEnergy ? readings.reduce((s, r) => s + (r.energyKwh || 0), 0) : null;

  const timestamps = readings.map((r) => new Date(r.timestamp).getTime());
  const daysObserved = Math.max(1, Math.round((Math.max(...timestamps) - Math.min(...timestamps)) / 86400000));

  return {
    windowLabel,
    daysObserved,
    avgIndoorTempC: round1(avgIndoorTempC),
    pctTimeBelow18C: round1((belowCold / n) * 100),
    avgHumidityPct: round1(avgHumidityPct),
    pctTimeAboveMouldRiskHumidity: round1((aboveMould / n) * 100),
    coldAndOccupiedFlagCount: coldAndOccupied,
    totalEnergyKwh: totalEnergyKwh !== null ? round1(totalEnergyKwh) : null,
  };
}

export function computePropertyInsights(
  ds: VerityDataSource,
  propertyId: string,
  start: string,
  end: string,
  windowLabel = "Observation window"
): PropertyInsights {
  const readings = ds.getReadings(propertyId, start, end);
  return { propertyId, window: computeWindowInsights(readings, windowLabel) };
}

export function computeRetrofitProjectInsights(
  ds: VerityDataSource,
  project: RetrofitProject
): RetrofitProjectInsights {
  const preReadings = ds.getReadings(project.propertyId, project.preWindow.start, project.preWindow.end);
  const postReadings = ds.getReadings(project.propertyId, project.postWindow.start, project.postWindow.end);

  const pre = computeWindowInsights(preReadings, "Pre-intervention");
  const post = computeWindowInsights(postReadings, "Post-intervention");

  const energyDeltaPct =
    pre.totalEnergyKwh && post.totalEnergyKwh
      ? round1(((post.totalEnergyKwh - pre.totalEnergyKwh) / pre.totalEnergyKwh) * 100)
      : null;

  return {
    projectId: project.id,
    propertyId: project.propertyId,
    contractorName: project.contractorName,
    interventionSummary: project.interventionSummary,
    pre,
    post,
    deltas: {
      avgIndoorTempDeltaC: round1(post.avgIndoorTempC - pre.avgIndoorTempC),
      pctTimeBelow18CDeltaPts: round1(post.pctTimeBelow18C - pre.pctTimeBelow18C),
      avgHumidityDeltaPct: round1(post.avgHumidityPct - pre.avgHumidityPct),
      energyDeltaPct,
      coldAndOccupiedFlagDelta: post.coldAndOccupiedFlagCount - pre.coldAndOccupiedFlagCount,
    },
  };
}

export function computePortfolioInsights(
  ds: VerityDataSource,
  portfolioId: string,
  start: string,
  end: string
): PortfolioInsights {
  const portfolio = ds.getPortfolio(portfolioId);
  if (!portfolio) throw new Error(`Unknown portfolio: ${portfolioId}`);

  const perProperty = portfolio.propertyIds.map((id) =>
    computePropertyInsights(ds, id, start, end, `${start.slice(0, 10)} to ${end.slice(0, 10)}`)
  );

  // Risk ranking: weight cold+occupied welfare flags highest, then cold
  // time share, then mould-risk humidity share. This is a simple, fully
  // deterministic scoring function -- not a claim about clinical risk
  // weighting, which should come from a qualified BPE methodology.
  const scored = perProperty
    .map((p) => ({ id: p.propertyId, score: scoreWindowRisk(p.window) }))
    .sort((a, b) => b.score - a.score);

  const avgColdSharePct = round1(
    perProperty.reduce((s, p) => s + p.window.pctTimeBelow18C, 0) / Math.max(1, perProperty.length)
  );
  const totalWelfareFlags = perProperty.reduce((s, p) => s + p.window.coldAndOccupiedFlagCount, 0);
  const atRiskPropertyIds = scored.filter((s) => s.score > 0).map((s) => s.id);

  return {
    portfolioId,
    portfolioName: portfolio.name,
    propertiesObserved: perProperty.length,
    window: { start, end },
    perProperty,
    atRiskPropertyIds,
    atRiskCount: atRiskPropertyIds.length,
    avgColdSharePct,
    totalWelfareFlags,
  };
}

/**
 * Single source of truth for "how risky is this one window's measured
 * data," used both by the board-report ranking below and by trend.ts's
 * multi-window streak/direction logic -- previously this weighting lived
 * only inline inside computePortfolioInsights, which meant trend.ts would
 * have had to silently duplicate the same 10/1/0.5 weights to agree with
 * it. NaN propagates through untouched on purpose: a window with zero
 * readings must never score as "0 risk" (which would read as *safe*), so
 * callers compare with `> 0`, under which NaN is correctly neither at-risk
 * nor mistaken for a clean bill of health.
 */
export function scoreWindowRisk(w: WindowInsights): number {
  return w.coldAndOccupiedFlagCount * 10 + w.pctTimeBelow18C * 1 + w.pctTimeAboveMouldRiskHumidity * 0.5;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
