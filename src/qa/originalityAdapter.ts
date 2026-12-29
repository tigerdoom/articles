/**
 * Two separate, independently pluggable checks, not one combined
 * "plagiarism/originality" provider -- they measure genuinely different
 * things and deserve different QA treatment (qa.ts):
 *
 * 1. Duplicate-content check (Copyscape) -- did this text come back
 *    matching an existing live page. A real, literal plagiarism finding.
 *    Blocking once a provider is configured: this is the one that can
 *    actually fail an article, same severity class as the grounding-type
 *    checks elsewhere in this codebase.
 * 2. AI-generation-probability check (Originality.ai) -- how likely this
 *    reads as AI-written. ALWAYS non-blocking, on purpose: every article
 *    in this pipeline is LLM-drafted by design and that's disclosed
 *    elsewhere, so a high AI score is not a failure condition, just an
 *    editorial signal ("this may need a heavier human editing pass").
 *
 * Same selection pattern as llm/adapter.ts: an explicit override env var
 * wins, otherwise auto-detect from whichever credential is present, and
 * fall back to a Noop implementation so the pipeline runs end-to-end
 * with zero external accounts -- an unconfigured check stays exactly as
 * visible-but-non-blocking as the stub it replaces.
 */

export interface DuplicateContentResult {
  provider: string; // "copyscape" | "none"
  configured: boolean;
  passed: boolean; // true if not configured (nothing to fail), or below threshold
  percentMatched: number | null; // highest percentage of submitted words matched to any single source found
  matchedUrl: string | null; // the source of that highest match, if any
  summary: string; // human-readable detail for QACheck.detail
}

export interface DuplicateContentProvider {
  name: string;
  checkDuplicateContent(text: string): Promise<DuplicateContentResult>;
}

export interface AiProbabilityResult {
  provider: string; // "originality-ai" | "none"
  configured: boolean;
  aiScore: number | null; // 0 (very unlikely AI) to 1 (very likely AI)
  summary: string;
}

export interface AiProbabilityProvider {
  name: string;
  checkAiProbability(text: string): Promise<AiProbabilityResult>;
}

/**
 * ORIGINALITY_PROVIDER, if set, wins outright ("copyscape" | "none").
 * Without it, auto-detect: use Copyscape once both COPYSCAPE_USERNAME and
 * COPYSCAPE_API_KEY are set (their API authenticates with a username AND
 * a key, not a single bearer token -- see copyscape.com/api-guide.php).
 * Falls back to a no-op so the QA gate behaves exactly as it did before
 * this feature existed when nothing is configured.
 */
export function getConfiguredDuplicateContentProvider(): DuplicateContentProvider {
  const explicit = (process.env.ORIGINALITY_PROVIDER || "").trim().toLowerCase();
  if (explicit === "copyscape") {
    const { CopyscapeProvider } = require("./copyscapeProvider");
    return new CopyscapeProvider();
  }
  if (explicit === "none") {
    const { NoopDuplicateContentProvider } = require("./noopOriginalityProvider");
    return new NoopDuplicateContentProvider();
  }
  if (explicit) {
    throw new Error(`Unknown ORIGINALITY_PROVIDER "${explicit}". Expected "copyscape" or "none".`);
  }

  if (process.env.COPYSCAPE_USERNAME && process.env.COPYSCAPE_API_KEY) {
    const { CopyscapeProvider } = require("./copyscapeProvider");
    return new CopyscapeProvider();
  }
  const { NoopDuplicateContentProvider } = require("./noopOriginalityProvider");
  return new NoopDuplicateContentProvider();
}

/**
 * ORIGINALITY_API_KEY, if set, switches on the Originality.ai AI-probability
 * signal. No explicit "provider choice" here yet -- Originality.ai is the
 * only AI-probability provider wired up in this pass, so there's nothing
 * to choose between (unlike duplicate-content, which is built the same
 * extensible way in case a second vendor is added later).
 */
export function getConfiguredAiProbabilityProvider(): AiProbabilityProvider {
  if (process.env.ORIGINALITY_API_KEY) {
    const { OriginalityAiProvider } = require("./originalityAiProvider");
    return new OriginalityAiProvider();
  }
  const { NoopAiProbabilityProvider } = require("./noopOriginalityProvider");
  return new NoopAiProbabilityProvider();
}
