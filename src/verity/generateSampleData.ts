/**
 * Produces data/verity-sample.json — a synthetic but structurally
 * plausible Verity-style dataset, since no live sensor export or API was
 * available in this session. Run with:
 *
 *   npx tsx src/verity/generateSampleData.ts
 *
 * Deterministic (seeded RNG) so re-running gives identical output. This
 * is fixture data for exercising the pipeline end-to-end, not a claim
 * about what a real Tricity Labs portfolio looks like.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Portfolio, Property, PropertyReading, RetrofitProject } from "./types";

function mulberry32(seed: number) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(42);

const HOURS_STEP = 4; // one reading every 4 hours

function isoAt(startDate: Date, hourOffset: number): string {
  const d = new Date(startDate.getTime() + hourOffset * 3600 * 1000);
  return d.toISOString();
}

interface Profile {
  baseTempC: number;
  tempNoise: number;
  baseHumidityPct: number;
  humidityNoise: number;
  occupancyRate: number; // 0-1
  baseEnergyKwh: number; // per 4h reading
}

function genReadings(propertyId: string, startDate: Date, days: number, profile: Profile): PropertyReading[] {
  const readings: PropertyReading[] = [];
  const steps = Math.floor((days * 24) / HOURS_STEP);
  for (let i = 0; i < steps; i++) {
    const hourOfDay = (i * HOURS_STEP) % 24;
    // Cold homes are coldest overnight/early morning - nudge temp down then.
    const nightDip = hourOfDay < 8 ? -1.2 : 0;
    const temp = profile.baseTempC + nightDip + (rng() - 0.5) * profile.tempNoise;
    const humidity = profile.baseHumidityPct + (rng() - 0.5) * profile.humidityNoise;
    const occupied = rng() < profile.occupancyRate;
    const energy = Math.max(0, profile.baseEnergyKwh + (rng() - 0.5) * profile.baseEnergyKwh * 0.4);
    readings.push({
      propertyId,
      timestamp: isoAt(startDate, i * HOURS_STEP),
      indoorTempC: round1(temp),
      relativeHumidityPct: round1(Math.min(100, Math.max(20, humidity))),
      occupied,
      energyKwh: round1(energy),
    });
  }
  return readings;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function daysInUtcMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/**
 * Concatenates one genReadings() call per calendar month, each with its
 * own Profile -- this is what lets a property's risk drift monthly
 * (e.g. baseTempC creeping down) rather than being one flat 60-day
 * block. Exists specifically to give trend.ts's multi-window streak/
 * direction logic real signal to detect: a single unbroken profile can
 * only ever look "stable," never "worsening."
 */
function genMonthlySeries(propertyId: string, year: number, startMonth0: number, profiles: Profile[]): PropertyReading[] {
  const out: PropertyReading[] = [];
  profiles.forEach((profile, i) => {
    const month0 = startMonth0 + i;
    const monthStart = new Date(Date.UTC(year, month0, 1));
    out.push(...genReadings(propertyId, monthStart, daysInUtcMonth(year, month0), profile));
  });
  return out;
}

function main() {
  const portfolioId = "portfolio_demo";
  const portfolio: Portfolio = {
    id: portfolioId,
    name: "Sample Housing Association",
    propertyIds: ["prop_1", "prop_2", "prop_3", "prop_4", "prop_5"],
  };

  const properties: Property[] = portfolio.propertyIds.map((id, i) => ({
    id,
    portfolioId,
    addressRef: `Property ${i + 1}`,
  }));

  // Properties 2-5: SIX consecutive months (Jan-Jun 2026), each property's
  // profile drifting month to month, used for both the portfolio-level
  // board report (a single window sliced out of this, e.g. May-Jun) and
  // the new risk-prognosis trend feature (which needs several consecutive
  // months of real drift to detect "consistently failing" against, not
  // just noise around a flat baseline).
  const TREND_YEAR = 2026;
  const TREND_START_MONTH0 = 0; // January

  const readings: PropertyReading[] = [
    // prop_2: high risk AND worsening -- cold-home time and welfare flags
    // climb every month. This is the clearest "consistently failing,
    // trending worse" candidate for the risk-prognosis demo.
    ...genMonthlySeries("prop_2", TREND_YEAR, TREND_START_MONTH0, [
      { baseTempC: 18.0, tempNoise: 1.8, baseHumidityPct: 62, humidityNoise: 9, occupancyRate: 0.7, baseEnergyKwh: 1.0 }, // Jan
      { baseTempC: 17.4, tempNoise: 1.8, baseHumidityPct: 63, humidityNoise: 9, occupancyRate: 0.72, baseEnergyKwh: 1.05 }, // Feb
      { baseTempC: 16.8, tempNoise: 1.9, baseHumidityPct: 65, humidityNoise: 9, occupancyRate: 0.73, baseEnergyKwh: 1.1 }, // Mar
      { baseTempC: 16.2, tempNoise: 1.9, baseHumidityPct: 66, humidityNoise: 10, occupancyRate: 0.75, baseEnergyKwh: 1.15 }, // Apr
      { baseTempC: 15.6, tempNoise: 2.0, baseHumidityPct: 67, humidityNoise: 10, occupancyRate: 0.77, baseEnergyKwh: 1.2 }, // May
      { baseTempC: 15.0, tempNoise: 2.0, baseHumidityPct: 68, humidityNoise: 10, occupancyRate: 0.8, baseEnergyKwh: 1.25 }, // Jun
    ]),
    // prop_3: moderate and roughly flat -- borderline some months, fine
    // others, without a clear sustained direction either way.
    ...genMonthlySeries("prop_3", TREND_YEAR, TREND_START_MONTH0, [
      { baseTempC: 19.2, tempNoise: 1.5, baseHumidityPct: 57, humidityNoise: 8, occupancyRate: 0.58, baseEnergyKwh: 1.35 },
      { baseTempC: 18.9, tempNoise: 1.5, baseHumidityPct: 58, humidityNoise: 8, occupancyRate: 0.6, baseEnergyKwh: 1.4 },
      { baseTempC: 19.1, tempNoise: 1.4, baseHumidityPct: 57, humidityNoise: 8, occupancyRate: 0.59, baseEnergyKwh: 1.4 },
      { baseTempC: 18.8, tempNoise: 1.6, baseHumidityPct: 59, humidityNoise: 8, occupancyRate: 0.61, baseEnergyKwh: 1.45 },
      { baseTempC: 19.0, tempNoise: 1.5, baseHumidityPct: 58, humidityNoise: 8, occupancyRate: 0.6, baseEnergyKwh: 1.4 },
      { baseTempC: 18.6, tempNoise: 1.5, baseHumidityPct: 57.9, humidityNoise: 8, occupancyRate: 0.6, baseEnergyKwh: 1.4 },
    ]),
    // prop_4: consistently low risk, if anything mildly improving --
    // exercises the "no sustained risk, no LLM call" path.
    ...genMonthlySeries("prop_4", TREND_YEAR, TREND_START_MONTH0, [
      { baseTempC: 20.6, tempNoise: 1.1, baseHumidityPct: 51, humidityNoise: 6, occupancyRate: 0.56, baseEnergyKwh: 1.55 },
      { baseTempC: 20.8, tempNoise: 1.0, baseHumidityPct: 50.5, humidityNoise: 6, occupancyRate: 0.55, baseEnergyKwh: 1.58 },
      { baseTempC: 20.9, tempNoise: 1.0, baseHumidityPct: 50, humidityNoise: 6, occupancyRate: 0.55, baseEnergyKwh: 1.6 },
      { baseTempC: 21.0, tempNoise: 1.0, baseHumidityPct: 50, humidityNoise: 6, occupancyRate: 0.54, baseEnergyKwh: 1.6 },
      { baseTempC: 21.1, tempNoise: 0.9, baseHumidityPct: 49.5, humidityNoise: 6, occupancyRate: 0.55, baseEnergyKwh: 1.62 },
      { baseTempC: 21.2, tempNoise: 1.0, baseHumidityPct: 50, humidityNoise: 6, occupancyRate: 0.55, baseEnergyKwh: 1.6 },
    ]),
    // prop_5: temp borderline throughout, but mould-risk humidity climbs
    // steadily -- a "consistently failing," humidity-driven counterpart
    // to prop_2's cold-driven pattern, to prove the prognosis narrative
    // actually reflects which factor is measured as the driver.
    ...genMonthlySeries("prop_5", TREND_YEAR, TREND_START_MONTH0, [
      { baseTempC: 18.7, tempNoise: 1.3, baseHumidityPct: 68, humidityNoise: 8, occupancyRate: 0.63, baseEnergyKwh: 1.25 },
      { baseTempC: 18.6, tempNoise: 1.3, baseHumidityPct: 70, humidityNoise: 8, occupancyRate: 0.64, baseEnergyKwh: 1.27 },
      { baseTempC: 18.5, tempNoise: 1.3, baseHumidityPct: 72, humidityNoise: 9, occupancyRate: 0.64, baseEnergyKwh: 1.29 },
      { baseTempC: 18.4, tempNoise: 1.4, baseHumidityPct: 74, humidityNoise: 9, occupancyRate: 0.65, baseEnergyKwh: 1.3 },
      { baseTempC: 18.3, tempNoise: 1.4, baseHumidityPct: 76, humidityNoise: 9, occupancyRate: 0.65, baseEnergyKwh: 1.31 },
      { baseTempC: 18.1, tempNoise: 1.3, baseHumidityPct: 78, humidityNoise: 9, occupancyRate: 0.65, baseEnergyKwh: 1.33 },
    ]),
  ];

  // Property 1: pre/post retrofit windows for the Verified Case Study demo.
  const preStart = new Date("2026-01-01T00:00:00Z");
  const preDays = 30;
  const postStart = new Date("2026-03-15T00:00:00Z");
  const postDays = 30;

  const preReadings = genReadings("prop_1", preStart, preDays, {
    baseTempC: 15.5, tempNoise: 2.2, baseHumidityPct: 72, humidityNoise: 10, occupancyRate: 0.8, baseEnergyKwh: 1.8,
  });
  const postReadings = genReadings("prop_1", postStart, postDays, {
    baseTempC: 19.8, tempNoise: 1.1, baseHumidityPct: 55, humidityNoise: 6, occupancyRate: 0.8, baseEnergyKwh: 1.0,
  });

  const allReadings = [...readings, ...preReadings, ...postReadings];

  const project: RetrofitProject = {
    id: "project_1",
    propertyId: "prop_1",
    portfolioId,
    contractorName: "Northland Retrofit Ltd",
    interventionSummary: "External wall insulation and air source heat pump installation, completed February 2026.",
    preWindow: {
      start: preStart.toISOString(),
      end: new Date(preStart.getTime() + preDays * 86400000).toISOString(),
    },
    postWindow: {
      start: postStart.toISOString(),
      end: new Date(postStart.getTime() + postDays * 86400000).toISOString(),
    },
  };

  const data = {
    portfolios: [portfolio],
    properties,
    readings: allReadings,
    projects: [project],
  };

  const outPath = path.join(__dirname, "..", "..", "data", "verity-sample.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(data, null, 2));
  console.log(`Wrote ${allReadings.length} readings, ${properties.length} properties, 1 project -> ${outPath}`);
}

main();
