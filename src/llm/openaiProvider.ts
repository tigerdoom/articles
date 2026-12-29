import { ArticleDraft } from "../types";
import { ArticleGenerationInput, LLMProvider, PrognosisDraft, RiskPrognosisGenerationInput } from "./adapter";
import { buildArticleDraftPrompt, buildRiskPrognosisPrompt } from "./promptBuilder";
import { estimateCostUsd, estimateTokensFromText } from "./pricing";
import { assertWithinBudget, recordUsage } from "./usageTracker";
import { parseJsonLoose } from "./jsonExtract";
import { withTransientRetry } from "./retry";
import { assertValidArticleDraft } from "./articleDraftValidation";
import { assertValidPrognosisDraft } from "./prognosisValidation";

/**
 * Real provider #2, wired but inert until OPENAI_API_KEY is set.
 *
 * Important, and easy to assume wrong: a ChatGPT *consumer* subscription
 * (Free/Go/Plus/Pro/Business) does NOT include API access. This class
 * calls the separate OpenAI Platform API (api.openai.com), which is
 * billed independently, pay-as-you-go, via its own account at
 * platform.openai.com with its own API key. See README "Using a
 * different LLM" before assuming a ChatGPT Go subscription already covers
 * this -- it doesn't, and there is no cross-billing between the two.
 *
 * Uses Chat Completions with JSON mode (response_format: json_object), so
 * the response is guaranteed parseable JSON directly -- unlike
 * anthropicProvider.ts, which has to regex-extract JSON out of freeform
 * text. GPT-5-class ("reasoning") models require `max_completion_tokens`
 * instead of the older `max_tokens` param; using the old name here would
 * fail outright rather than silently degrade, so this is deliberate, not
 * a typo.
 */
export class OpenAIProvider implements LLMProvider {
  name = "openai";
  private apiKey: string;
  private model: string;

  constructor(model = "gpt-5") {
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
      throw new Error(
        "OPENAI_API_KEY is not set. Note this is separate from a ChatGPT subscription (Go/Plus/etc) -- API access needs its own key and billing from platform.openai.com. Use MockProvider or AnthropicProvider instead until it's set."
      );
    }
    this.apiKey = key;
    this.model = model;
  }

  async generateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft> {
    // Same retry reasoning as anthropicProvider.ts: truncation and
    // malformed JSON are both probabilistic failures, not systematic
    // ones, so a bounded retry (a genuine new paid call each time) gives
    // the same prompt a real second chance before surfacing an error.
    return withTransientRetry(() => this.attemptGenerateArticleDraft(input), 2);
  }

  private async attemptGenerateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft> {
    const prompt = buildArticleDraftPrompt(input);

    // Same reasoning as anthropicProvider.ts's MAX_TOKENS -- that file's
    // comment has the full story, including a real truncation this cap
    // hit at 8,192 in production. GPT-5 supports a much higher ceiling
    // than this on Chat Completions; 16,384 mirrors the Anthropic
    // provider's headroom so neither provider inherits the same class of
    // bug at a different number.
    const MAX_TOKENS = 16384;

    // Pre-call guardrail: estimate worst case BEFORE spending anything.
    const worstCaseInputTokens = estimateTokensFromText(prompt);
    const worstCaseCostUsd = estimateCostUsd(this.model, worstCaseInputTokens, MAX_TOKENS);
    assertWithinBudget(worstCaseCostUsd);

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        max_completion_tokens: MAX_TOKENS,
        response_format: { type: "json_object" },
        // JSON mode requires the word "json" to appear in the prompt --
        // buildArticleDraftPrompt() already says "valid JSON" in its
        // schema instructions, so this is satisfied without a special case.
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices: { message: { content: string }; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };

    // Post-call: log ACTUAL spend, not the worst-case estimate -- same
    // discipline as anthropicProvider.ts. Logged even if generation is
    // about to be rejected below (truncated), because the tokens were
    // genuinely spent regardless of whether the result is usable.
    if (data.usage) {
      recordUsage({
        provider: "openai",
        model: this.model,
        task: "article_draft",
        inputTokens: data.usage.prompt_tokens,
        outputTokens: data.usage.completion_tokens,
      });
    }

    const choice = data.choices?.[0];
    if (!choice) {
      throw new Error("OpenAI response contained no choices.");
    }

    if (choice.finish_reason === "length") {
      throw new Error(
        `GPT's response was cut off after hitting the ${MAX_TOKENS}-token output limit before finishing the article JSON. This isn't a formatting bug -- the draft was too long to fit. Try a shorter word-count target on the brief, or raise MAX_TOKENS in src/llm/openaiProvider.ts further.`
      );
    }

    try {
      // JSON mode makes syntactically invalid output rare (OpenAI enforces
      // valid JSON at the token-decoding level), but this still routes
      // through the same repair-then-strict-fail path as the Anthropic
      // provider for defense in depth and consistent error messages.
      return parseJsonLoose<ArticleDraft>(choice.message.content, assertValidArticleDraft);
    } catch (e) {
      throw new Error(
        `OpenAI response contained JSON that failed to parse, even after an automatic repair attempt (${(e as Error).message}). First 200 chars of what came back: ${JSON.stringify(choice.message.content.slice(0, 200))}`
      );
    }
  }

  async generateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft> {
    return withTransientRetry(() => this.attemptGenerateRiskPrognosis(input), 2);
  }

  private async attemptGenerateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft> {
    const prompt = buildRiskPrognosisPrompt(input);

    // Same reasoning as anthropicProvider.ts's risk-prognosis cap: a few
    // short paragraphs plus two small arrays, nowhere near article length.
    const MAX_TOKENS = 2048;

    const worstCaseInputTokens = estimateTokensFromText(prompt);
    const worstCaseCostUsd = estimateCostUsd(this.model, worstCaseInputTokens, MAX_TOKENS);
    assertWithinBudget(worstCaseCostUsd);

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        max_completion_tokens: MAX_TOKENS,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices: { message: { content: string }; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };

    if (data.usage) {
      recordUsage({
        provider: "openai",
        model: this.model,
        task: "risk_prognosis",
        inputTokens: data.usage.prompt_tokens,
        outputTokens: data.usage.completion_tokens,
      });
    }

    const choice = data.choices?.[0];
    if (!choice) {
      throw new Error("OpenAI response contained no choices.");
    }

    if (choice.finish_reason === "length") {
      throw new Error(
        `GPT's risk-prognosis response was cut off after hitting the ${MAX_TOKENS}-token output limit. Raise MAX_TOKENS in src/llm/openaiProvider.ts's attemptGenerateRiskPrognosis if this recurs.`
      );
    }

    try {
      return parseJsonLoose<PrognosisDraft>(choice.message.content, assertValidPrognosisDraft);
    } catch (e) {
      throw new Error(
        `OpenAI response contained JSON that failed to parse, even after an automatic repair attempt (${(e as Error).message}). First 200 chars of what came back: ${JSON.stringify(choice.message.content.slice(0, 200))}`
      );
    }
  }
}
