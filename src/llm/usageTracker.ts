import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { estimateCostUsd } from "./pricing";
import { writeFileAtomic } from "../fsAtomic";

const LEDGER_PATH = path.join(__dirname, "..", "..", "data", "llm-usage.json");

export interface UsageEntry {
  id: string;
  timestamp: string; // ISO
  provider: string; // "anthropic", "openai", "perplexity", "google" ...
  model: string;
  task: string; // "article_draft", "geo_audit", "verity_polish", ...
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export class BudgetExceededError extends Error {
  constructor(public capUsd: number, public spentUsd: number, public wouldSpendUsd: number) {
    super(
      `Refusing this call: month-to-date spend $${spentUsd.toFixed(2)} + this call's worst-case ` +
        `$${wouldSpendUsd.toFixed(2)} would exceed the configured cap of $${capUsd.toFixed(2)} ` +
        `(BLG_MONTHLY_BUDGET_USD). This cap is shared across every real (non-mock/non-noop) LLM, ` +
        `Copyscape, and Originality.ai call -- raise it, wait for next month, or switch back to a ` +
        `mock/noop provider.`
    );
  }
}

/**
 * The one thing standing between "we set an API key" and "we got a
 * surprise bill." Every real (non-mock) provider call should: (1) call
 * assertWithinBudget() with a worst-case cost estimate BEFORE making the
 * request, so a call that would blow the budget never happens at all,
 * and (2) call recordUsage() with the ACTUAL token counts from the
 * response afterward, so the ledger reflects real spend, not estimates.
 *
 * Default behavior is log-only: if BLG_MONTHLY_BUDGET_USD isn't set,
 * nothing is ever blocked, but every call is still recorded so `blg
 * usage` has something to show. Enforcement only turns on once you've
 * explicitly told the system what your limit is.
 */

function loadLedger(): UsageEntry[] {
  if (!fs.existsSync(LEDGER_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(LEDGER_PATH, "utf-8"));
  } catch (e) {
    // The ledger is a log, not primary data -- losing history here is
    // annoying but not catastrophic the way losing store.json would be.
    // Preserve the corrupted file for inspection and start fresh rather
    // than crashing every command that touches usage/spend.
    const corruptPath = `${LEDGER_PATH}.corrupted-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    fs.copyFileSync(LEDGER_PATH, corruptPath);
    console.error(
      `[usageTracker] data/llm-usage.json failed to parse (${(e as Error).message}). Preserved at ${corruptPath} and starting a fresh ledger.`
    );
    return [];
  }
}

function saveLedger(entries: UsageEntry[]): void {
  const dir = path.dirname(LEDGER_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(LEDGER_PATH, JSON.stringify(entries, null, 2));
}

function getCapUsd(): number | null {
  const raw = process.env.BLG_MONTHLY_BUDGET_USD;
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function currentMonthKey(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getMonthToDateSpendUsd(month = currentMonthKey()): number {
  return loadLedger()
    .filter((e) => e.timestamp.slice(0, 7) === month)
    .reduce((sum, e) => sum + e.costUsd, 0);
}

/**
 * Call before making a real API request. Throws BudgetExceededError and
 * does NOT record anything if a cap is configured and would be exceeded.
 * No-ops (allows the call) if no cap is set.
 */
export function assertWithinBudget(worstCaseCostUsd: number): void {
  const cap = getCapUsd();
  if (cap === null) return;
  const spent = getMonthToDateSpendUsd();
  if (spent + worstCaseCostUsd > cap) {
    throw new BudgetExceededError(cap, spent, worstCaseCostUsd);
  }
}

/** Call after a real API request completes, with actual token counts from the response. */
export function recordUsage(params: {
  provider: string;
  model: string;
  task: string;
  inputTokens: number;
  outputTokens: number;
}): UsageEntry {
  const costUsd = estimateCostUsd(params.model, params.inputTokens, params.outputTokens);
  const entry: UsageEntry = {
    id: `usage_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: new Date().toISOString(),
    ...params,
    costUsd,
  };
  const ledger = loadLedger();
  ledger.push(entry);
  saveLedger(ledger);
  return entry;
}

/**
 * Same ledger, same budget guard, but for providers that don't bill by
 * token (e.g. Copyscape's per-word plagiarism search -- see
 * qa/copyscapeProvider.ts). `costUsd` here must be a real, known cost —
 * either read directly off the API response (Copyscape returns its own
 * `cost` field, so this is exact, not estimated) or 0 with the caller
 * documenting why no dollar figure is available (see
 * originalityAiProvider.ts, which doesn't get a cost back from its
 * endpoint). Never a guessed number — same rule as estimateCostUsd()
 * refusing to guess at an unlisted model's price.
 */
export function recordFlatUsage(params: {
  provider: string;
  model: string;
  task: string;
  costUsd: number;
  /** Free-form context (e.g. word count) for the ledger row -- not used in any cost math. */
  note?: string;
}): UsageEntry {
  const entry: UsageEntry = {
    id: `usage_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: new Date().toISOString(),
    provider: params.provider,
    model: params.model,
    task: params.note ? `${params.task} (${params.note})` : params.task,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: params.costUsd,
  };
  const ledger = loadLedger();
  ledger.push(entry);
  saveLedger(ledger);
  return entry;
}

export interface UsageSummary {
  month: string;
  capUsd: number | null;
  spentUsd: number;
  remainingUsd: number | null;
  callCount: number;
  byProvider: Record<string, { calls: number; costUsd: number }>;
}

export function getUsageSummary(month = currentMonthKey()): UsageSummary {
  const entries = loadLedger().filter((e) => e.timestamp.slice(0, 7) === month);
  const cap = getCapUsd();
  const spentUsd = entries.reduce((s, e) => s + e.costUsd, 0);
  const byProvider: UsageSummary["byProvider"] = {};
  for (const e of entries) {
    byProvider[e.provider] = byProvider[e.provider] || { calls: 0, costUsd: 0 };
    byProvider[e.provider].calls++;
    byProvider[e.provider].costUsd += e.costUsd;
  }
  return {
    month,
    capUsd: cap,
    spentUsd,
    remainingUsd: cap !== null ? cap - spentUsd : null,
    callCount: entries.length,
    byProvider,
  };
}
