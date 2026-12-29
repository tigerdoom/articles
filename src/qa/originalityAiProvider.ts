import { AiProbabilityProvider, AiProbabilityResult } from "./originalityAdapter";
import { recordFlatUsage } from "../llm/usageTracker";

/**
 * Real provider, wired but untested against a live account -- no
 * Originality.ai credentials were available in this session (same
 * honesty rule as anthropicProvider.ts: "wired but inert until a key is
 * set"). Endpoint and payload shape are the documented v1 AI-detection
 * scan route (POST api.originality.ai/api/v1/scan/ai, X-OAI-API-KEY
 * header, {"content": "..."} body, response {"score": {"ai": 0-1,
 * "original": 0-1}}), checked against Originality.ai's own help center
 * and third-party developer guides in August 2026 -- see README.
 *
 * Deliberately does NOT implement Originality.ai's separate plagiarism
 * endpoint (a v2 route referenced in their docs site as
 * docs.originality.ai/reference/post_api-v2-scan-plag): its exact
 * request/response shape wasn't reliably confirmable in this session, and
 * shipping a guessed field name here would risk silently mis-parsing a
 * real result -- the same reason publisher.ts refuses unimplemented
 * connectors instead of guessing at their API. Copyscape
 * (copyscapeProvider.ts) is the literal duplicate-content check; this
 * provider is intentionally scoped to the AI-probability signal only,
 * which IS well-documented.
 *
 * This score is informational-only and NEVER blocking, on purpose --
 * every article this pipeline produces is LLM-drafted by design and that
 * fact is disclosed elsewhere, so "this reads as AI-written" is not a
 * failure condition here. See originalityAdapter.ts's file comment.
 */
export class OriginalityAiProvider implements AiProbabilityProvider {
  name = "originality-ai";
  private apiKey: string;

  constructor() {
    const key = process.env.ORIGINALITY_API_KEY;
    if (!key) {
      throw new Error("ORIGINALITY_API_KEY is not set. Use NoopAiProbabilityProvider instead until it is.");
    }
    this.apiKey = key;
  }

  async checkAiProbability(text: string): Promise<AiProbabilityResult> {
    const res = await fetch("https://api.originality.ai/api/v1/scan/ai", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-OAI-API-KEY": this.apiKey,
      },
      body: JSON.stringify({ content: text }),
    });

    if (!res.ok) {
      throw new Error(`Originality.ai API error ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as { score?: { ai?: number; original?: number } };
    const aiScore = typeof data.score?.ai === "number" ? data.score.ai : null;

    // Originality.ai bills against a pre-purchased credit pool and this
    // endpoint's response does not return a per-call dollar cost (unlike
    // Copyscape's `cost` field) -- logging a guessed number here would
    // violate the same "refuse to guess" rule pricing.ts enforces for
    // unlisted LLM models. Recorded as $0 with that limitation stated
    // explicitly, rather than fabricated -- check the Originality.ai
    // dashboard for actual credit spend.
    recordFlatUsage({
      provider: "originality-ai",
      model: "originality-scan-ai-v1",
      task: "ai_probability_check",
      costUsd: 0,
      note: "cost not returned by this endpoint -- billed via credit pool, check dashboard",
    });

    if (aiScore === null) {
      return {
        provider: "originality-ai",
        configured: true,
        aiScore: null,
        summary: "Originality.ai response did not include an AI score in the expected shape -- treat as unavailable, not as a clean result.",
      };
    }

    return {
      provider: "originality-ai",
      configured: true,
      aiScore,
      summary: `AI-generation probability: ${Math.round(aiScore * 100)}% (informational only -- every article here is LLM-drafted by design; this signal is for editorial judgment, not a pass/fail gate).`,
    };
  }
}
