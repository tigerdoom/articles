import { AiProbabilityProvider, AiProbabilityResult, DuplicateContentProvider, DuplicateContentResult } from "./originalityAdapter";

/**
 * Default when no credential is configured for either check. Reproduces
 * the exact behavior qa.ts had before this feature existed: a named,
 * visible, always-non-blocking "not configured" result, never silently
 * marked as passed and never silently omitted -- see qa.ts's original
 * stubCheck() comment.
 */
export class NoopDuplicateContentProvider implements DuplicateContentProvider {
  name = "none";

  async checkDuplicateContent(_text: string): Promise<DuplicateContentResult> {
    return {
      provider: "none",
      configured: false,
      passed: true,
      percentMatched: null,
      matchedUrl: null,
      summary:
        "No duplicate-content provider configured (set COPYSCAPE_USERNAME + COPYSCAPE_API_KEY -- see README). Non-blocking: shown as outstanding, not silently marked as passed, and not currently required to approve an article.",
    };
  }
}

export class NoopAiProbabilityProvider implements AiProbabilityProvider {
  name = "none";

  async checkAiProbability(_text: string): Promise<AiProbabilityResult> {
    return {
      provider: "none",
      configured: false,
      aiScore: null,
      summary: "No AI-probability provider configured (set ORIGINALITY_API_KEY -- see README). Informational only, never blocking.",
    };
  }
}
