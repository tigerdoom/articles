/**
 * Per-million-token USD pricing, keyed by model id. These are point-in-time
 * numbers (checked August 2026) and WILL drift — providers change pricing
 * without notice. This table exists so cost estimates and the budget
 * guardrail have something to compute against; it is not a live-fetched
 * source of truth. Update it when you see a pricing change, and treat any
 * cost figure this file produces as an estimate, not an invoice.
 */
export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

export const PRICING: Record<string, ModelPricing> = {
  // Anthropic — https://www.anthropic.com/pricing (checked Aug 2026)
  "claude-sonnet-5": { inputPerMillion: 3, outputPerMillion: 15 }, // promo $2/$10 through 2026-08-31
  "claude-opus-5": { inputPerMillion: 5, outputPerMillion: 25 },
  "claude-haiku-4-5-20251001": { inputPerMillion: 1, outputPerMillion: 5 },
  "claude-fable-5": { inputPerMillion: 10, outputPerMillion: 50 },
  // OpenAI — https://openai.com/api/pricing (checked Aug 2026). Separate
  // billing from any ChatGPT consumer subscription (Go/Plus/Pro/etc) --
  // API usage is pay-as-you-go against an OPENAI_API_KEY, not covered by
  // a ChatGPT app subscription.
  "gpt-5": { inputPerMillion: 1.25, outputPerMillion: 10 },
  // Google — https://ai.google.dev/gemini-api/docs/pricing (checked Dec 2026)
  // Flash is the workhorse here (compliance.* category classification + 400-500 word summary generation,
  // paid via GEMINI_API_KEY separate from any Google Workspace subscription). Pro reserved for an
  // eventual quality upgrade on the summary leg if ever needed. Prices are per-million token.
  "gemini-2.5-flash": { inputPerMillion: 0.30, outputPerMillion: 2.50 },
  "gemini-2.5-pro":   { inputPerMillion: 1.25, outputPerMillion: 10.00 },
  // Gemini 3.5 generation — gemini-2.5-flash was retired for new users
  // around Dec 2026 and replaced by gemini-3.5-flash-lite. Prices below
  // are initial estimates (Google's published pricing may differ by a
  // few cents either way); update the moment a real invoice disagrees.
  // The budget guard's worst-case math is still conservative at these
  // values.
  "gemini-3.5-flash-lite": { inputPerMillion: 0.10, outputPerMillion: 0.40 },
  "gemini-3.5-flash":      { inputPerMillion: 0.30, outputPerMillion: 2.50 },
};

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICING[model];
  if (!p) {
    throw new Error(
      `No pricing entry for model "${model}" in src/llm/pricing.ts. Add one before spending against it — refusing to guess.`
    );
  }
  return (inputTokens / 1_000_000) * p.inputPerMillion + (outputTokens / 1_000_000) * p.outputPerMillion;
}

/** Rough chars-per-token heuristic for pre-call worst-case estimates only. Never used for billing/logging — actual usage always comes from the API response. */
export function estimateTokensFromText(text: string): number {
  return Math.ceil(text.length / 4);
}
