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
