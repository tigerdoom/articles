import { assertWithinBudget, recordUsage } from "../llm/usageTracker";
import { estimateCostUsd, estimateTokensFromText } from "../llm/pricing";

/**
 * Low-level Gemini (Google AI Studio) API wrapper used by the compliance
 * sync pipeline. Deliberately NOT a full LLMProvider implementation — the
 * article-drafting pipeline keeps using whichever provider LLM_PROVIDER /
 * ANTHROPIC_API_KEY selects (today: Anthropic). Gemini is only reached for
 * the TWO Path-C differentiation tasks:
 *
 *   1. guideCategoryClassifier.ts — picks one of 15 category slugs for an
 *      incoming article so the per-category archive model (Phase 1
 *      migration 20261221000029_guides_category_archive.sql in the
 *      Directory repo) knows where it belongs.
 *
 *   2. guideSummarizer.ts — reshapes the long article into a 400-500 word
 *      directory-audience summary with substantively different sentence
 *      structure. Both surfaces end up self-canonical because the text
 *      actually differs — Google doesn't filter one as a duplicate of the
 *      other.
 *
 * Using a second vendor for these two tasks is a second benefit on top of
 * the SEO differentiation: Anthropic and Google don't share rate-limit or
 * outage events, so a Claude outage or quota exhaustion no longer blocks
 * the Directory sync — article drafting still uses Claude, the summary
 * leg still uses Gemini.
 *
 * Uses the REST v1beta endpoint directly via fetch so this file has no
 * new dependency beyond Node's built-in fetch. Same pattern as
 * src/llm/anthropicProvider.ts, including its budget-guard discipline:
 * pre-call worst-case estimate against BLG_MONTHLY_BUDGET_USD, post-call
 * recordUsage with the real token counts the API returns.
 */

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export interface GeminiCallOptions {
  /** Defaults to gemini-3.5-flash-lite — Google's cheapest current model (replaces the retired gemini-2.5-flash, Dec 2026). Pass "gemini-3.5-flash" for a quality bump on the summary leg if ever needed. */
  model?: string;
  /** 0.0 deterministic, 1.0 most varied. Classifier → 0.1; summary → 0.4. */
  temperature?: number;
  /** Hard ceiling on output tokens. 50 for classifier, 2000 for summary. */
  maxOutputTokens?: number;
}

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

/**
 * Single-prompt call. Returns the model's text output, stripped of any
 * leading/trailing whitespace. Throws on any transport/API error — the
 * calling sync pipeline catches and surfaces the message to the admin.
 *
 * Budget guardrail is pre-call (as with anthropicProvider): worst-case
 * cost is estimated as if maxOutputTokens were fully consumed, and the
 * call never happens if that would exceed BLG_MONTHLY_BUDGET_USD.
 */
export async function generateWithGemini(prompt: string, options: GeminiCallOptions = {}): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error("GEMINI_API_KEY is not set. Add it to .env.local (free key at https://aistudio.google.com/apikey).");
  }

  const model = options.model ?? DEFAULT_MODEL;
  const temperature = options.temperature ?? 0.3;
  const maxOutputTokens = options.maxOutputTokens ?? 1024;

  // Pre-call budget guard — same pattern as anthropicProvider.ts.
  const worstCaseInputTokens = estimateTokensFromText(prompt);
  const worstCaseCostUsd = estimateCostUsd(model, worstCaseInputTokens, maxOutputTokens);
  assertWithinBudget(worstCaseCostUsd);

  const url = `${API_BASE}/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens,
      },
    }),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new Error(`Gemini API error ${res.status}: ${errorText.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
  };

  const candidate = data.candidates?.[0];
  if (!candidate) {
    throw new Error(`Gemini returned no candidate. Raw response: ${JSON.stringify(data).slice(0, 500)}`);
  }
  if (candidate.finishReason && candidate.finishReason !== "STOP") {
    throw new Error(`Gemini stopped unexpectedly (reason: ${candidate.finishReason}). Likely hit maxOutputTokens — raise it or shorten the prompt.`);
  }

  const text = candidate.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text.trim()) {
    throw new Error("Gemini returned an empty text response.");
  }

  // Record actual usage against the monthly budget tracker.
  // recordUsage computes costUsd itself from pricing.ts (see usageTracker.ts).
  const usedInputTokens = data.usageMetadata?.promptTokenCount ?? worstCaseInputTokens;
  const usedOutputTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
  recordUsage({
    provider: "google",
    model,
    task: "guide_sync",
    inputTokens: usedInputTokens,
    outputTokens: usedOutputTokens,
  });

  return text.trim();
}
