import { PropertyRiskTrend, PropertyRiskTrendPoint, RiskTrendDirection } from "./types";
import { VerityDataSource } from "./dataSource";
import { computeWindowInsights, scoreWindowRisk } from "./insights";

/**
 * "Does this property learn" was the wrong question to answer with a
 * model that trains on feedback -- there's no reward signal, no labels,
 * and no legitimate way to learn from a handful of housing-association
 * properties without overfitting to noise. What board reports actually
 * need is simpler and more trustworthy: look at the SAME deterministic
 * per-window risk score (scoreWindowRisk, insights.ts) across several
 * consecutive windows and ask whether it has stayed bad. That's this
 * file. Nothing here is trained, tuned, or persisted between runs -- the
 * same readings always produce the same trend.
 */

/** A property counts as "consistently failing" once it has been at-risk for this many consecutive observed windows. Chosen to require more than one bad month (which could be a cold snap) before triggering an LLM-drafted prognosis. */
export const SUSTAINED_RISK_STREAK_THRESHOLD = 2;

/** A risk-score swing smaller than this between the first and last scored window is treated as noise, not a genuine trend -- roughly one welfare flag's worth of movement (scoreWindowRisk weights a single cold+occupied flag at 10). */
const TREND_NOISE_BAND = 5;

export interface WindowBoundary {
  start: string;
  end: string;
  label: string;
}

/**
 * `months` consecutive calendar-month windows ending at `endIso`. The
 * final window is truncated to `endIso` itself if that falls mid-month,
 * so a trend never claims to have observed days that haven't happened
 * yet. Independent of whatever data actually exists for a property --
 * computePropertyRiskTrend below is what turns "no readings in this
 * window" into an honest NaN/no-data point rather than skipping it.
 */
export function trailingMonthlyWindows(endIso: string, months: number): WindowBoundary[] {
  if (!Number.isInteger(months) || months < 1) {
    throw new Error(`months must be a positive integer, got ${months}.`);
  }
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) {
    throw new Error(`Invalid endIso date: "${endIso}".`);
  }
  const endMonthStart = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));

  const boundaries: WindowBoundary[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const bucketStart = new Date(endMonthStart);
    bucketStart.setUTCMonth(bucketStart.getUTCMonth() - i);
    const bucketEndExclusive = new Date(bucketStart);
    bucketEndExclusive.setUTCMonth(bucketEndExclusive.getUTCMonth() + 1);

    const isLastBucket = i === 0;
    const windowEnd = isLastBucket && end.getTime() < bucketEndExclusive.getTime() ? end : bucketEndExclusive;

    boundaries.push({
      start: bucketStart.toISOString(),
      end: windowEnd.toISOString(),
      label: bucketStart.toISOString().slice(0, 7), // "YYYY-MM"
    });
  }
  return boundaries;
}

export function computePropertyRiskTrend(
  ds: VerityDataSource,
  propertyId: string,
  boundaries: WindowBoundary[]
): PropertyRiskTrend {
  const points: PropertyRiskTrendPoint[] = boundaries.map((b) => {
    const readings = ds.getReadings(propertyId, b.start, b.end);
    const window = computeWindowInsights(readings, b.label);
    const riskScore = scoreWindowRisk(window);
    return { windowLabel: b.label, start: b.start, end: b.end, window, riskScore, atRisk: riskScore > 0 };
  });

  let consecutiveFailingWindows = 0;
  for (let i = points.length - 1; i >= 0; i--) {
    if (!points[i].atRisk) break;
    consecutiveFailingWindows++;
  }

  let longestFailingStreak = 0;
  let running = 0;
  for (const p of points) {
    if (p.atRisk) {
      running++;
      longestFailingStreak = Math.max(longestFailingStreak, running);
    } else {
      running = 0;
    }
  }

  const scoredPoints = points.filter((p) => Number.isFinite(p.riskScore));
  let direction: RiskTrendDirection = "insufficient_data";
  let firstScoredWindow: PropertyRiskTrendPoint | undefined;
  let lastScoredWindow: PropertyRiskTrendPoint | undefined;

  if (scoredPoints.length >= 2) {
    firstScoredWindow = scoredPoints[0];
    lastScoredWindow = scoredPoints[scoredPoints.length - 1];
    const delta = lastScoredWindow.riskScore - firstScoredWindow.riskScore;
    if (delta > TREND_NOISE_BAND) direction = "worsening";
    else if (delta < -TREND_NOISE_BAND) direction = "improving";
    else direction = "stable";
  } else if (scoredPoints.length === 1) {
    firstScoredWindow = lastScoredWindow = scoredPoints[0];
  }

  return {
    propertyId,
    points,
    windowsWithData: scoredPoints.length,
    consecutiveFailingWindows,
    longestFailingStreak,
    direction,
    firstScoredWindow,
    lastScoredWindow,
  };
}
