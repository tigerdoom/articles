import * as fs from "node:fs";
import * as path from "node:path";
import { Portfolio, Property, PropertyReading, RetrofitProject } from "./types";

const SAMPLE_PATH = path.join(__dirname, "..", "..", "data", "verity-sample.json");

interface RawData {
  portfolios: Portfolio[];
  properties: Property[];
  readings: PropertyReading[];
  projects: RetrofitProject[];
}

/**
 * Single seam between this module and wherever real Verity data actually
 * lives (sensor gateway DB, Supabase, a data-warehouse export). Everything
 * downstream (insights.ts, narrativeTemplates.ts) only ever calls these
 * functions — never reads data/verity-sample.json directly — so pointing
 * this at a real source later is a one-file change, same pattern as
 * src/store.ts for the content engine.
 */
export interface VerityDataSource {
  getPortfolio(id: string): Portfolio | undefined;
  getProperties(portfolioId: string): Property[];
  getReadings(propertyId: string, start: string, end: string): PropertyReading[];
  getProject(id: string): RetrofitProject | undefined;
}

class JsonFileDataSource implements VerityDataSource {
  private data: RawData;

  constructor(filePath: string) {
    if (!fs.existsSync(filePath)) {
      throw new Error(
        `No Verity sample data at ${filePath}. Run "npx tsx src/verity/generateSampleData.ts" first.`
      );
    }
    this.data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  }

  getPortfolio(id: string) {
    return this.data.portfolios.find((p) => p.id === id);
  }
  getProperties(portfolioId: string) {
    return this.data.properties.filter((p) => p.portfolioId === portfolioId);
  }
  getReadings(propertyId: string, start: string, end: string) {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    return this.data.readings.filter((r) => {
      if (r.propertyId !== propertyId) return false;
      const t = new Date(r.timestamp).getTime();
      return t >= s && t <= e;
    });
  }
  getProject(id: string) {
    return this.data.projects.find((p) => p.id === id);
  }
}

export function getVerityDataSource(): VerityDataSource {
  return new JsonFileDataSource(SAMPLE_PATH);
}
