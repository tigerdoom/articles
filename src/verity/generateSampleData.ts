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
const DAYS = 60;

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

  const commonStart = new Date("2026-05-01T00:00:00Z");

  // Properties 2-5: a single continuous window, varying risk profiles, used for
  // the portfolio-level board report / benchmarking demo.
  const readings: PropertyReading[] = [
    ...genReadings("prop_2", commonStart, DAYS, {
      baseTempC: 16.2, tempNoise: 2.0, baseHumidityPct: 68, humidityNoise: 10, occupancyRate: 0.75, baseEnergyKwh: 1.1,
    }), // high risk: cold, frequently occupied
    ...genReadings("prop_3", commonStart, DAYS, {
      baseTempC: 19.0, tempNoise: 1.5, baseHumidityPct: 58, humidityNoise: 8, occupancyRate: 0.6, baseEnergyKwh: 1.4,
    }), // moderate
    ...genReadings("prop_4", commonStart, DAYS, {
      baseTempC: 21.0, tempNoise: 1.0, baseHumidityPct: 50, humidityNoise: 6, occupancyRate: 0.55, baseEnergyKwh: 1.6,
    }), // low risk
    ...genReadings("prop_5", commonStart, DAYS, {
      baseTempC: 18.5, tempNoise: 1.3, baseHumidityPct: 74, humidityNoise: 9, occupancyRate: 0.65, baseEnergyKwh: 1.3,
    }), // mould-risk humidity, temp borderline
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
