import { ArticleDraft, ContentBrief, OrgProfile } from "../types";
import { PropertyRiskTrend } from "../verity/types";

export interface ArticleGenerationInput {
  org: OrgProfile;
  brief: ContentBrief;
}

export interface RiskPrognosisGenerationInput {
  propertyId: string;
  addressRef: string;
  trend: PropertyRiskTrend;
}

/**
 * What a real provider must return for a risk prognosis. Deliberately NOT
 * allowed to contain new numbers -- see promptBuilder.ts's
 * buildRiskPrognosisPrompt() for the constraints given to the model, and
 * groundingCheck.ts, which re-verifies this after the fact rather than
 * trusting the prompt alone.
 */
export interface PrognosisDraft {
  narrative: string; // 2-4 short paragraphs, plain prose
  likelyScenariosIfUnaddressed: string[]; // hedged, qualitative bullet points
  keyRiskFactors: string[]; // the measured factors (by name) driving the assessment
}

/**
 * Every LLM-backed capability in this codebase (article drafting, GEO
 * prompt-panel checks, Verity risk prognoses) goes through an interface
 * like this one so the mock provider and a real provider are
 * interchangeable without touching pipeline code.
 */
export interface LLMProvider {
  name: string;
  generateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft>;
  generateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft>;
}

/**
 * Provider selection: LLM_PROVIDER, if set, wins outright ("anthropic" |
 * "openai" | "mock") -- useful once more than one real key is configured
 * and you want to force a specific one (e.g. an A/B comparison, or a
 * temporary fallback while one provider is down). Without it, auto-detect
 * from whichever key is present, preferring Anthropic for backward
 * compatibility with earlier behavior. Falls back to the mock provider so
 * the pipeline always runs end-to-end with zero external accounts.
 */
export function getConfiguredProvider(): LLMProvider {
  const explicit = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (explicit === "anthropic") {
    const { AnthropicProvider } = require("./anthropicProvider");
    return new AnthropicProvider();
  }
  if (explicit === "openai") {
    const { OpenAIProvider } = require("./openaiProvider");
    return new OpenAIProvider();
  }
  if (explicit === "mock") {
    const { MockProvider } = require("./mockProvider");
    return new MockProvider();
  }
  if (explicit) {
    throw new Error(`Unknown LLM_PROVIDER "${explicit}". Expected "anthropic", "openai", or "mock".`);
  }

  // No explicit choice -- auto-detect from whichever key is present.
  if (process.env.ANTHROPIC_API_KEY) {
    // Lazy require to avoid a hard dependency on the key existing.
    const { AnthropicProvider } = require("./anthropicProvider");
    return new AnthropicProvider();
  }
  if (process.env.OPENAI_API_KEY) {
    const { OpenAIProvider } = require("./openaiProvider");
    return new OpenAIProvider();
  }
  const { MockProvider } = require("./mockProvider");
  return new MockProvider();
}
