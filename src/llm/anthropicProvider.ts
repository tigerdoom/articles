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
 * Real provider, wired but inert until ANTHROPIC_API_KEY is set.
 *
 * Not invoked anywhere unless getConfiguredProvider() (adapter.ts) detects
 * the key. Uses the Messages API directly via fetch so this file has no
 * extra dependency beyond Node's built-in fetch.
 */
export class AnthropicProvider implements LLMProvider {
  name = "anthropic";
  private apiKey: string;
  private model: string;

  constructor(model = "claude-sonnet-5") {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) {
      throw new Error("ANTHROPIC_API_KEY is not set. Use MockProvider instead.");
    }
    this.apiKey = key;
    this.model = model;
  }

  async generateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft> {
    // Two distinct real, paid failures have hit this call: a truncation
    // (output cut off mid-JSON) and a malformed-JSON escaping issue (an
    // unescaped quote inside a string value, most likely to happen on
    // topics that themselves involve quoting a word, e.g. "independent").
    // Both are probabilistic, not systematic -- the same prompt often
    // succeeds cleanly on a second attempt. withTransientRetry re-runs the
    // whole attempt (a genuine new paid call, own budget check, own usage
    // record) up to twice before giving up and surfacing the error.
    return withTransientRetry(() => this.attemptGenerateArticleDraft(input), 2);
  }

  private async attemptGenerateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft> {
    const prompt = buildArticleDraftPrompt(input);

    // A full structured draft (BLUF, 3 things, 4-6 takeaways, 5-7+ sections,
    // product tie-in, sources, links, images) targeting ~2,400 words of
    // prose plus its JSON scaffolding has a real token cost above what its
    // word count alone suggests. This cap has already been raised once
    // before (4,096 -> 8,192) and STILL hit the ceiling on a real
    // generation (793 input / exactly 8,192 output tokens -- a clean cutoff,
    // not a coincidence). Truncated JSON doesn't fail with a helpful
    // "unfinished" error -- it fails with a raw V8 syntax error like
    // "Expected ',' or ']' after array element", which is confusing on its
    // own but always traces back to the same cause: not enough room to
    // finish.
    //
    // claude-sonnet-5 supports up to 128,000 output tokens on the standard
    // synchronous Messages API (checked Aug 2026; no beta header needed at
    // this scale -- that's only required for the async Batch API's 300k
    // ceiling, which doesn't apply to this interactive pipeline). 16,384
    // gives roughly 2x headroom over the highest real output token count
    // seen so far, while keeping the pre-call worst-case budget estimate
    // (below) realistic rather than pricing every call as if it might use
    // all 128k. If this cap is ever hit again, it's safe to raise further,
    // well short of 128,000.
    const MAX_TOKENS = 16384;

    // Pre-call guardrail: estimate worst case (all of max_tokens actually
    // used) BEFORE spending anything. If this would exceed a configured
    // BLG_MONTHLY_BUDGET_USD cap, the call never happens.
    const worstCaseInputTokens = estimateTokensFromText(prompt);
    const worstCaseCostUsd = estimateCostUsd(this.model, worstCaseInputTokens, MAX_TOKENS);
    assertWithinBudget(worstCaseCostUsd);

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: MAX_TOKENS,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      content: { type: string; text: string }[];
      usage?: { input_tokens: number; output_tokens: number };
      stop_reason?: string;
    };

    // Post-call: log ACTUAL spend, not the worst-case estimate. This is
    // the number `blg usage` reports and the number future budget checks
    // sum against — it has to come from the API response, never a guess.
    // Logged even on a truncated/failed generation below, because the
    // tokens were genuinely spent regardless of whether we could use the
    // result.
    if (data.usage) {
      recordUsage({
        provider: "anthropic",
        model: this.model,
        task: "article_draft",
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
      });
    }

    // Catch truncation explicitly, before attempting to parse. A response
    // cut off by the token cap fails JSON.parse with a generic syntax
    // error that gives no hint about the actual cause -- this makes the
    // real cause visible instead.
    if (data.stop_reason === "max_tokens") {
      throw new Error(
        `Claude's response was cut off after hitting the ${MAX_TOKENS}-token output limit before finishing the article JSON. Usage: ${data.usage?.output_tokens ?? "unknown"} output tokens. This isn't a formatting bug -- the draft was too long to fit. Try a shorter word-count target on the brief, or raise MAX_TOKENS in src/llm/anthropicProvider.ts further.`
      );
    }

    const text = data.content.map((c) => c.text).join("");
    try {
      // Tries strict JSON.parse first; only falls back to jsonrepair for
      // the small-syntax-slip case (e.g. an unescaped quote) -- see
      // jsonExtract.ts. A genuinely truncated response still fails here
      // (repair can't invent the missing closing braces), which is
      // exactly what feeds back into withTransientRetry above.
      return parseJsonLoose<ArticleDraft>(text, assertValidArticleDraft);
    } catch (e) {
      throw new Error(
        `Anthropic response contained JSON that failed to parse, even after an automatic repair attempt (${(e as Error).message}). This usually means the response was truncated or malformed rather than a code bug here. First 200 chars of what came back: ${JSON.stringify(text.slice(0, 200))}`
      );
    }
  }

  async generateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft> {
    // Same transient-failure reasoning as generateArticleDraft above.
    return withTransientRetry(() => this.attemptGenerateRiskPrognosis(input), 2);
  }

  private async attemptGenerateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft> {
    const prompt = buildRiskPrognosisPrompt(input);

    // A prognosis is a few short paragraphs plus two small string arrays --
    // nowhere near the length of a full article draft, so this cap is
    // deliberately much lower than the 16,384 used above. Keeps the
    // pre-call worst-case budget estimate realistic and each call cheap;
    // raise it if a real truncation is ever observed here.
    const MAX_TOKENS = 2048;

    const worstCaseInputTokens = estimateTokensFromText(prompt);
    const worstCaseCostUsd = estimateCostUsd(this.model, worstCaseInputTokens, MAX_TOKENS);
    assertWithinBudget(worstCaseCostUsd);

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: MAX_TOKENS,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      content: { type: string; text: string }[];
      usage?: { input_tokens: number; output_tokens: number };
      stop_reason?: string;
    };

    if (data.usage) {
      recordUsage({
        provider: "anthropic",
        model: this.model,
        task: "risk_prognosis",
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
      });
    }

    if (data.stop_reason === "max_tokens") {
      throw new Error(
        `Claude's risk-prognosis response was cut off after hitting the ${MAX_TOKENS}-token output limit. Usage: ${data.usage?.output_tokens ?? "unknown"} output tokens. Raise MAX_TOKENS in src/llm/anthropicProvider.ts's attemptGenerateRiskPrognosis if this recurs.`
      );
    }

    const text = data.content.map((c) => c.text).join("");
    try {
      return parseJsonLoose<PrognosisDraft>(text, assertValidPrognosisDraft);
    } catch (e) {
      throw new Error(
        `Anthropic response contained JSON that failed to parse, even after an automatic repair attempt (${(e as Error).message}). First 200 chars of what came back: ${JSON.stringify(text.slice(0, 200))}`
      );
    }
  }
}
