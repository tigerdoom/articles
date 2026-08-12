import { ArticleDraft, ArticleSection, ContentType } from "../types";
import { ArticleGenerationInput, LLMProvider } from "./adapter";

const FORMAT_NOTE: Record<ContentType, string> = {
  guide: "",
  comparison: " This piece weighs the leading approaches side by side so you can compare trade-offs directly.",
  listicle: " Structured as a scannable, most-important-point-first list.",
  faq: " Organized around the specific questions teams ask most often, rather than a single narrative.",
  how_to: " Written as a step-by-step walkthrough you can follow directly.",
  other: "",
};

/**
 * Deterministic, dependency-free stand-in for a real LLM call.
 *
 * This does NOT try to be a good writer. It exists so the pipeline (brief
 * -> draft -> structuring -> QA) is fully exercisable today, with the exact
 * same interface a real Claude/GPT call will implement later. Swap
 * getConfiguredProvider() to AnthropicProvider once ANTHROPIC_API_KEY is
 * set and nothing else in the pipeline changes.
 */
export class MockProvider implements LLMProvider {
  name = "mock";

  async generateArticleDraft(input: ArticleGenerationInput): Promise<ArticleDraft> {
    const { org, brief } = input;
    const kw = brief.targetKeyword;
    const secondary = brief.secondaryKeywords;
    const contentType = brief.contentType || "guide";
    const h1 = brief.h1Heading || `${capitalize(kw)}: A Practical Guide`;
    const titleTag = brief.titleTag || h1;
    const referenceSources = brief.referenceSources ?? [];
    const referenceNote = referenceSources.length
      ? ` This expands on ${org.name}'s existing writing on the topic into a fuller, structured resource.`
      : "";

    const sectionTopics = [
      `What is ${kw}, and why it matters for ${org.industry}`,
      `Key components of ${kw}`,
      `Common mistakes when approaching ${kw}`,
      `How to evaluate options for ${kw}`,
      `A practical checklist before you act on ${kw}`,
    ];

    // Real questions found on Reddit (src/research/redditSource.ts) get
    // their own section, using the actual question as the heading --
    // proves the field flows all the way to the rendered article even in
    // mock mode, without needing a real LLM key. Capped at 2 so a long
    // community-questions list can't blow the word-count budget; the
    // per-section word target below is computed against the FINAL total
    // section count (regular + community) so adding these sections
    // doesn't push the article outside the QA gate's word-count range --
    // that's a real bug this caught in testing, not a hypothetical one.
    const communityQuestions = (brief.communityQuestions ?? []).slice(0, 2);
    const totalSectionCount = sectionTopics.length + communityQuestions.length;
    const perSectionWords = Math.round(brief.wordCountTarget / (totalSectionCount + 2));

    const sections: ArticleSection[] = sectionTopics.map((heading, i) => ({
      heading,
      content: padToWords(buildParagraphPool(kw, secondary, org, heading), perSectionWords),
      proTip:
        i % 2 === 0
          ? `Pro Tip: When dealing with ${kw}, verify the specifics against your own data before generalizing from industry benchmarks.`
          : undefined,
    }));

    for (const q of communityQuestions) {
      sections.push({
        heading: q.question,
        content: padToWords(
          [
            `This is a real question found being asked online, not one this pipeline invented -- see the source thread for the original discussion.`,
            `In short: ${kw} is the relevant starting point, and the specifics depend on ${org.industry === "other" ? "your situation" : `how ${org.industry} organizations typically approach this`}.`,
            `${org.name}'s answer to this is grounded in measured data rather than a general rule of thumb, which is usually where a quick forum answer and a defensible answer diverge.`,
          ],
          perSectionWords
        ),
      });
    }

    const productTieIn: ArticleSection = {
      heading: `How ${org.name} helps with ${kw}`,
      content: padToWords(
        [
          `${org.name} is built for teams that need to act on ${kw} without adding operational overhead.`,
          `Rather than treating ${kw} as a one-off project, ${org.name} treats it as an ongoing capability: ${(
            org.products[0] || "the core product"
          )} is designed to keep the underlying data current as conditions change.`,
          `For organizations already evaluating ${secondary[0] || kw}, that operational continuity is usually the deciding factor over a one-time report.`,
        ],
        Math.round(brief.wordCountTarget * 0.08)
      ),
    };

    return {
      title: h1,
      titleTag,
      bluf: `${capitalize(kw)} determines a meaningful share of outcomes in ${org.industry}, and getting the fundamentals right early avoids costly rework later. This guide covers what it is, how to evaluate it, and where teams most often go wrong.${FORMAT_NOTE[contentType]}${referenceNote}`,
      threeThings: [
        `${capitalize(kw)} is not a single decision — it is a recurring practice that needs revisiting as conditions change.`,
        `Most failures trace back to unclear ownership, not lack of information.`,
        `Independent, measured evidence beats modeled estimates every time the two disagree.`,
      ],
      keyTakeaways: [
        { point: "Definition", detail: `${capitalize(kw)} covers the practical scope described in this guide, specific to ${org.industry}.` },
        { point: "Primary risk", detail: `Acting on stale or modeled data instead of current, measured data.` },
        { point: "Who should own it", detail: `A named owner with authority to act on findings, not a shared responsibility.` },
        { point: `${org.name}'s role`, detail: `Provides the continuous, independent layer most teams are missing today.` },
      ],
      sections,
      productTieIn,
      sources: [
        { title: "Industry benchmark report", url: `https://example-research.org/${slug(kw)}` },
        { title: `${capitalize(org.industry)} standards body guidance`, url: `https://example-standards.org/${slug(org.industry)}` },
        { title: "Independent case study", url: `https://example-cases.org/${slug(kw)}-case-study` },
        ...communityQuestions.slice(0, 3).map((q) => ({
          title: `Community discussion: ${q.question.length > 70 ? `${q.question.slice(0, 67)}...` : q.question}`,
          url: q.url,
        })),
        ...referenceSources
          .filter((r) => !!r.sourceUrl)
          .slice(0, 3)
          .map((r) => ({ title: `Originally explored in: ${r.title}`, url: r.sourceUrl! })),
      ],
      internalLinks: (org.internalPages.length > 0 ? org.internalPages : [`https://${org.domain}/`]).slice(0, 6).map(
        (url, i) => ({ anchor: `learn more about ${secondary[i] || kw}`, url })
      ),
      images: [
        { altText: `Diagram illustrating ${kw} workflow`, placement: "after-intro" },
        { altText: `Chart comparing approaches to ${kw}`, placement: "mid-article" },
        { altText: `${org.name} product screenshot relevant to ${kw}`, placement: "product-tie-in" },
      ],
    };
  }
}

function buildParagraphPool(
  kw: string,
  secondary: string[],
  org: { industry: string; name: string },
  heading: string
): string[] {
  return [
    `${heading} starts with a clear definition, because vague framing is where most teams lose time.`,
    `In ${org.industry}, ${kw} is frequently confused with adjacent concepts like ${secondary[0] || "related terminology"}, which leads to mismatched expectations.`,
    `A useful test: can you point to the specific evidence that supports a claim about ${kw}, or are you relying on an assumption carried over from last year?`,
    `Teams that treat ${kw} as a recurring practice rather than a one-time project consistently outperform those that don't, because conditions relevant to ${kw} change continuously.`,
    `The practical implication is that ${kw} needs a named owner, a review cadence, and a source of current — not modeled — data.`,
  ];
}

function padToWords(sentences: string[], targetWords: number): string {
  const out: string[] = [];
  let words = 0;
  let i = 0;
  while (words < targetWords) {
    const s = sentences[i % sentences.length];
    out.push(s);
    words += s.split(/\s+/).length;
    i++;
    if (i > 200) break; // safety valve
  }
  return out.join(" ");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}
