import { ArticleGenerationInput } from "./adapter";

/**
 * Single source of truth for the article-generation prompt, shared by
 * every real LLM provider (Anthropic, OpenAI, ...). Before this existed,
 * adding a field like titleTag/contentType meant editing near-identical
 * prompt text in every provider file separately -- a guaranteed way for
 * providers to quietly drift out of sync with each other. The mock
 * provider doesn't use this (it never calls an LLM), but every real
 * provider should route through here rather than building its own prompt.
 */
export function buildArticleDraftPrompt(input: ArticleGenerationInput): string {
  const { org, brief } = input;

  const contentTypeGuidance: Record<string, string> = {
    guide: "a comprehensive guide format",
    comparison: "a comparison format that weighs the leading approaches/options directly against each other",
    listicle: "a scannable, list-first format leading with the most important points",
    faq: "a format organized around the specific questions a reader would ask, not a single narrative",
    how_to: "a step-by-step, numbered-sequence how-to format",
    other: "whichever format best fits the topic",
  };
  const contentType = brief.contentType || "guide";

  const titleInstruction = brief.h1Heading
    ? `Use this exact H1/title (do not alter it): "${brief.h1Heading}".`
    : `Write a clear, keyword-relevant H1/title for the "title" field.`;
  const titleTagInstruction = brief.titleTag
    ? `Use this exact SEO title tag for the "titleTag" field (do not alter it): "${brief.titleTag}".`
    : `Also write a concise SEO title tag for the "titleTag" field (ideally under ~60 characters) -- it may be phrased slightly differently or more compactly than the H1.`;

  const communityQuestionsBlock = brief.communityQuestions?.length
    ? `\nReal questions found being asked by real people online (sourced from Reddit -- these are genuine, not invented). Directly answer at least two of them somewhere in the sections, and where it's a natural fit, cite the exact thread as a source with a title like "Community discussion: <short version of the question>" and its real URL:\n${brief.communityQuestions
        .map((q) => `- "${q.question}" (${q.url})`)
        .join("\n")}\n`
    : "";

  const referenceSourcesBlock = brief.referenceSources?.length
    ? `\nExisting content this organization already wrote and published elsewhere (e.g. a LinkedIn article) -- this is real, genuine source material, not something to invent around. Expand on it into the fuller structure required below, stay factually consistent with what it says, and do not simply restate or lightly reword it -- this needs to be a genuinely fuller, better-structured piece for the website, not a repost. If a reference has a URL, cite it as a source with a title like "Originally explored in: <reference title>" and that exact URL.\n${brief.referenceSources
        .map((r, i) => `--- Reference ${i + 1}: "${r.title}"${r.sourceUrl ? ` (${r.sourceUrl})` : ""} ---\n${r.content}`)
        .join("\n\n")}\n`
    : "";

  const schemaInstructions = `
Return ONLY valid JSON matching this TypeScript shape, no prose outside the JSON:

{
  "title": string,                // the on-page H1
  "titleTag": string,              // SEO <title> tag -- may be phrased shorter/differently from the H1, aim for under ~60 characters
  "bluf": string,                 // 2-3 sentence answer-first opening
  "threeThings": string[3],       // "three things to know" bullets
  "keyTakeaways": {"point": string, "detail": string}[4-6],
  "sections": {"heading": string, "content": string, "proTip"?: string}[5-7],
  "productTieIn": {"heading": string, "content": string},
  "sources": {"title": string, "url": string}[3+],
  "internalLinks": {"anchor": string, "url": string}[5+],
  "images": {"altText": string, "placement": string}[3+]
}`;

  return `You are writing an SEO/GEO-optimized article for ${org.name} (${org.domain}), a ${org.industry} company. Brand tone: ${org.toneDescriptors.join(", ") || "professional, clear"}. Products/offerings: ${org.products.join(", ") || "n/a"}.

Target keyword: "${brief.targetKeyword}". Secondary keywords: ${brief.secondaryKeywords.join(", ")}.
Target word count: approximately ${brief.wordCountTarget}.
Internal link targets available on the client site: ${brief.internalLinkTargets.join(", ") || org.domain}.
Content type: write this as ${contentTypeGuidance[contentType]}, while still filling every field in the schema below.
${titleInstruction}
${titleTagInstruction}
${communityQuestionsBlock}${referenceSourcesBlock}
Write the article content per the schema below. The article must be answer-first (BLUF), cite real-sounding but genuinely careful, non-fabricated claims, include a distinct "Pro Tip" in at least two sections, and end with a natural (not salesy) product tie-in section.
${schemaInstructions}`;
}
