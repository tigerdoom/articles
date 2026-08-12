import { Article, ContentBrief, OrgProfile } from "../types";
import { getConfiguredProvider } from "../llm/adapter";
import { renderMarkdown, buildJsonLd } from "./renderer";
import { runQA } from "./qa";
import { newId, saveArticle } from "../store";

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

  const author = pickAuthor(org);
  const renderedMarkdown = renderMarkdown(draft, org, author);
  const jsonLd = buildJsonLd(draft, org, author);
  const qaReport = runQA(draft, renderedMarkdown, brief.wordCountTarget, !!author);

  const article: Article = {
    id: newId("article"),
    orgId: org.id,
    briefId: brief.id,
    draft,
    renderedMarkdown,
    jsonLd,
    status: qaReport.passed ? "qa_passed" : "qa_failed",
    qaReport,
    createdAt: new Date().toISOString(),
    authorId: author?.id,
  };

  return saveArticle(article);
}
