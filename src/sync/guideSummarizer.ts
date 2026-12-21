import { Article } from "../types";
import { generateWithGemini } from "./geminiClient";

/**
 * Generate a 400-500 word plain-practical summary of a long article for
 * publication on compliance.tricitylabs.com/guides. Uses Gemini (not the
 * article's original LLM provider) deliberately: different vendor and
 * different prompt produce substantively different wording and sentence
 * structure, which is what Path C requires for SEO. Google's duplicate
 * detection looks at actual text, not canonical tags alone, so handing
 * the Directory a reshaped version with visibly different prose keeps
 * BOTH compliance.* AND articles.* indexable.
 *
 * The output targets the Directory's deliberately-minimal markdown
 * parser (src/lib/guide-markdown.ts over there): `##` headings, `-`
 * bullets, paragraphs, and `[text](url)` links. Nothing else is
 * supported — bold, italic, images, tables, H1 and horizontal rules
 * render as literal source text on the Directory side.
 *
 * The summary always ends with a "Where to go next" section pointing
 * back to the long-form article on articles.tricitylabs.com. That link
 * is the natural backlink that preserves articles.*'s SEO authority
 * under Path C.
 */

export interface GuideSummaryInput {
  article: Article;
  /** Absolute URL of the long-form article on articles.tricitylabs.com. Rendered as "[Read the full guide](url)" at the foot of the summary. */
  fullArticleUrl: string;
}

export async function generateGuideSummary(input: GuideSummaryInput): Promise<string> {
  const { article, fullArticleUrl } = input;

  // Use the rendered long-form markdown as the source — it's the final,
  // human-reviewed, QA-passed text. More reliable than reassembling from
  // ArticleDraft fields, and it includes any late edits the author made.
  const source = article.renderedMarkdown ?? "";
  if (!source.trim()) {
    throw new Error(`Article ${article.id} has no renderedMarkdown — can't summarise.`);
  }

  const prompt = `You are rewriting a long UK property-compliance article as a short practical guide for the TriCity Property Compliance Directory (compliance.tricitylabs.com). The directory audience is landlords, managing agents and compliance officers who want the practical answer fast.

RULES (follow all):

1. Length: 400-500 words of body text, absolute maximum 550. Count the words in your head before finishing.
2. Different wording and sentence structure from the source article. This is for SEO — Google's duplicate-content check looks at actual text, not canonical tags. Rephrase in your own words throughout; do not copy sentences verbatim.
3. Use ONLY these markdown elements:
   - ## for section headings (level-2 only)
   - - for bullet points (one dash, one space)
   - Plain paragraph text
   - [visible text](https://url) for inline links
   Do NOT use: bold (**), italic (*), # or ### headings, images (![..](..)), tables, horizontal rules (---), or any HTML.
4. Open with 1-2 sentences of practical orientation. Do NOT start with "In this article", "This guide covers", or anything meta.
5. 2-3 ## sections grouping the practical points. Each section opens with 1-2 sentences of plain prose; then 3-5 bullet points if the material suits bullets, or more prose if it doesn't.
6. End with a "## Where to go next" section containing exactly one bullet linking to the full article:
   - [Read the full guide](${fullArticleUrl})
7. UK spelling throughout (recognise, organise, colour, etc).
8. Plain English. No jargon that the article itself doesn't introduce.
9. Factual and conservative. Do not invent new facts, dates, prices or regulations that the source article does not already state.

SOURCE ARTICLE:

${source}

Now produce the summary. Reply with the summary markdown ALONE — no preamble, no "Here is the summary", no explanation after.`;

  const summary = await generateWithGemini(prompt, { temperature: 0.4, maxOutputTokens: 2000 });

  // Defensive strip: Gemini very occasionally wraps the whole output in
  // triple-backtick code fences despite being told not to. Peel them off.
  return summary.replace(/^```(?:markdown|md)?\s*/i, "").replace(/\s*```$/i, "").trim();
}
