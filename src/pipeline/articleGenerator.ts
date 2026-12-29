import { Article, ContentBrief, OrgProfile } from "../types";
import { getConfiguredProvider } from "../llm/adapter";
import { renderMarkdown, buildJsonLd } from "./renderer";
import { runQA } from "./qa";
import { newId, saveArticle } from "../store";
import {
  AiProbabilityResult,
  DuplicateContentResult,
  getConfiguredAiProbabilityProvider,
  getConfiguredDuplicateContentProvider,
} from "../qa/originalityAdapter";
import { resolveArticleImages } from "../images/resolveImages";

/**
 * A real, configured provider erroring (rate limit, network blip, "no
 * credits remaining") must never silently discard the LLM draft that was
 * already generated and paid for above -- so this never rethrows.
 * Instead it fails CLOSED: a configured-but-erroring duplicate-content
 * check is treated as blocking (passed=false, blocking=true) rather than
 * silently waved through, on the same "false positive is cheap, false
 * negative isn't" reasoning as groundingCheck.ts. The AI-probability
 * check is never blocking regardless (see originalityAdapter.ts), so its
 * error path just surfaces the message for visibility.
 */
async function safeCheckDuplicateContent(text: string): Promise<DuplicateContentResult> {
  const provider = getConfiguredDuplicateContentProvider();
  try {
    return await provider.checkDuplicateContent(text);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      provider: provider.name,
      configured: true,
      passed: false,
      percentMatched: null,
      matchedUrl: null,
      summary: `Duplicate-content check failed to complete (${message}). Treated as blocking until this can be re-run successfully.`,
    };
  }
}

async function safeCheckAiProbability(text: string): Promise<AiProbabilityResult> {
  const provider = getConfiguredAiProbabilityProvider();
  try {
    return await provider.checkAiProbability(text);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      provider: provider.name,
      configured: true,
      aiScore: null,
      summary: `AI-probability check failed to complete (${message}). Informational only -- not blocking either way.`,
    };
  }
}

/**
 * Picks the org's primary author, if one is configured, for the byline.
 * Deliberately does NOT fall back to inventing a name -- an article with
 * no byline is honest; an article with a fabricated one isn't. See
 * AuthorProfile's doc comment in types.ts.
 */
function pickAuthor(org: OrgProfile) {
  return org.authors?.[0];
}

/**
 * Phase 1 orchestrator: brief -> LLM draft -> deterministic render -> QA
 * gate -> persisted Article with a status the rest of the system can key
 * off (draft / qa_passed / qa_failed). Nothing here ever sets a status to
 * "approved" or "published" — those are separate, explicit actions (see
 * cli.ts `approve` and Phase 2 publishing), so a generated article can
 * never reach a live site without a human step in between.
 */
export async function generateArticle(org: OrgProfile, brief: ContentBrief): Promise<Article> {
  const provider = getConfiguredProvider();
  const draft = await provider.generateArticleDraft({ org, brief });

  // Generated up front (not at the end, like it used to be) because both
  // image resolution and the final render need a stable id to key off:
  // resolveArticleImages() downloads real photos into data/media/<id>/,
  // and renderMarkdown() needs those resolved photos to build the images
  // section before the rest of the pipeline runs.
  const articleId = newId("article");

  // Real photos or nothing -- never a placeholder. No-op (no network
  // call) with an empty result if no IMAGE_PROVIDER is configured; see
  // images/resolveImages.ts. Runs before renderMarkdown() specifically
  // because the images section is part of the rendered output, not
  // patched in afterward.
  const resolvedImages = await resolveArticleImages(draft.images, articleId);

  const author = pickAuthor(org);
  const renderedMarkdown = renderMarkdown(draft, org, author, resolvedImages);
  const jsonLd = buildJsonLd(draft, org, author);

  // Both are no-ops (no network call, no cost) unless their respective
  // credential is configured -- see qa/originalityAdapter.ts. Errors are
  // caught inside the safeCheck* wrappers above, never thrown here, so a
  // Copyscape/Originality.ai hiccup can't discard the LLM draft that was
  // already generated and paid for above.
  const [duplicateContent, aiProbability] = await Promise.all([
    safeCheckDuplicateContent(renderedMarkdown),
    safeCheckAiProbability(renderedMarkdown),
  ]);

  const qaReport = runQA(
    draft,
    renderedMarkdown,
    brief.wordCountTarget,
    !!author,
    duplicateContent,
    aiProbability,
    resolvedImages,
    provider.name,
    brief.secondaryKeywords
  );

  const article: Article = {
    id: articleId,
    orgId: org.id,
    briefId: brief.id,
    draft,
    renderedMarkdown,
    jsonLd,
    status: qaReport.passed ? "qa_passed" : "qa_failed",
    qaReport,
    createdAt: new Date().toISOString(),
    authorId: author?.id,
    resolvedImages,
    generatedBy: provider.name,
  };

  return saveArticle(article);
}
