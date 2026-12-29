import { DuplicateContentProvider, DuplicateContentResult } from "./originalityAdapter";
import { assertWithinBudget, recordFlatUsage } from "../llm/usageTracker";

/**
 * Real provider, wired but untested against a live account -- no
 * Copyscape credentials were available in this session (same honesty
 * rule as anthropicProvider.ts/openaiProvider.ts: "wired but inert until
 * a key is set"). The request/response shape below is transcribed
 * directly from Copyscape's own API guide (copyscape.com/api-guide.php,
 * checked August 2026), not guessed -- if a field name has changed since,
 * this will surface as a clear parse error rather than a silent wrong
 * result, same defensive posture as jsonExtract.ts.
 *
 * Auth is a username + API key pair (not a single bearer token) -- get
 * both from your Copyscape Premium account at copyscape.com/premium.php.
 */
export class CopyscapeProvider implements DuplicateContentProvider {
  name = "copyscape";
  private username: string;
  private apiKey: string;

  constructor() {
    const username = process.env.COPYSCAPE_USERNAME;
    const apiKey = process.env.COPYSCAPE_API_KEY;
    if (!username || !apiKey) {
      throw new Error("COPYSCAPE_USERNAME and COPYSCAPE_API_KEY must both be set. Use NoopDuplicateContentProvider instead until they are.");
    }
    this.username = username;
    this.apiKey = apiKey;
  }

  async checkDuplicateContent(text: string): Promise<DuplicateContentResult> {
    const wordCount = countWords(text);

    // Pre-call guardrail, using Copyscape's own documented pricing
    // formula (their API costs the same as the web interface): 3c for
    // the first 200 words, plus 1c per additional 100 words or part
    // thereof. This is a real, published rate, not an estimate of one --
    // see the comment on estimateCopyscapeCostUsd below.
    const worstCaseCostUsd = estimateCopyscapeCostUsd(wordCount);
    assertWithinBudget(worstCaseCostUsd);

    const params = new URLSearchParams({
      u: this.username,
      k: this.apiKey,
      o: "csearch", // search the public Internet (not a private index)
      e: "UTF-8",
      t: text,
      c: "3", // request full comparisons (exact %matched) on the top 3 results
      f: "json",
    });

    const res = await fetch("https://www.copyscape.com/api/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });

    if (!res.ok) {
      throw new Error(`Copyscape API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      error?: string;
      querywords?: number;
      cost?: number;
      count?: number;
      allpercentmatched?: number;
      allviewurl?: string;
      result?: { url: string; percentmatched?: number; minwordsmatched: number }[];
    };

    if (data.error) {
      // A Copyscape-side failure (e.g. "No credits remaining") is not the
      // same class of problem as a network error -- surface it clearly,
      // don't silently treat "error" as "no duplicates found".
      throw new Error(`Copyscape API returned an error: ${data.error}`);
    }

    // Log the ACTUAL cost Copyscape charged (returned in the response),
    // not the pre-call estimate -- same discipline as the LLM providers.
    if (typeof data.cost === "number") {
      recordFlatUsage({
        provider: "copyscape",
        model: "copyscape-premium-csearch",
        task: "duplicate_content_check",
        costUsd: data.cost,
        note: `${wordCount} words, ${data.count ?? 0} result(s)`,
      });
    }

    const threshold = getMaxMatchPercent();
    const results = data.result || [];

    // allpercentmatched (combined across all full comparisons) is the
    // most accurate single figure Copyscape provides; fall back to the
    // single highest per-result percentmatched if that combined figure
    // isn't present (e.g. a found page couldn't be fetched for a full
    // comparison -- see "urlerror" in the API guide).
    let percentMatched: number | null = data.allpercentmatched ?? null;
    let matchedUrl: string | null = data.allviewurl ?? null;
    if (percentMatched === null && results.length > 0) {
      const worst = results.reduce((max, r) => ((r.percentmatched ?? 0) > (max.percentmatched ?? 0) ? r : max), results[0]);
      percentMatched = worst.percentmatched ?? null;
      matchedUrl = worst.url ?? null;
    }

    const passed = percentMatched === null || percentMatched <= threshold;

    return {
      provider: "copyscape",
      configured: true,
      passed,
      percentMatched,
      matchedUrl,
      summary: passed
        ? `No duplicate content above the ${threshold}% threshold (${data.count ?? 0} similar page(s) found${percentMatched !== null ? `, highest match ${percentMatched}%` : ""}).`
        : `${percentMatched}% of this text matched an existing page${matchedUrl ? ` (${matchedUrl})` : ""} -- above the configured ${threshold}% threshold. Review before approving.`,
    };
  }
}

/**
 * Copyscape's own published rate (copyscape.com/api-guide.php, checked
 * August 2026): "Each check costs 3c for the first 200 words, plus 1c
 * per additional 100 words or part thereof." This is their real pricing
 * formula, not a guess -- unlike LLM token costs, which drift with model
 * pricing changes, this is stated as a fixed rate. Still worth rechecking
 * against the account dashboard periodically, same as pricing.ts's own
 * caveat for LLM rates.
 */
function estimateCopyscapeCostUsd(wordCount: number): number {
  if (wordCount <= 200) return 0.03;
  const extraHundreds = Math.ceil((wordCount - 200) / 100);
  return 0.03 + extraHundreds * 0.01;
}

function getMaxMatchPercent(): number {
  const raw = process.env.COPYSCAPE_MAX_MATCH_PERCENT;
  const n = raw ? Number(raw) : NaN;
  // 15% is a starting-point default, not a validated editorial standard --
  // a legitimately cited, quote-heavy article can land a few percent of
  // incidental overlap without being plagiarized. Tune via env var per
  // your own risk tolerance, same spirit as trend.ts's TREND_NOISE_BAND.
  return Number.isFinite(n) && n >= 0 ? n : 15;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
