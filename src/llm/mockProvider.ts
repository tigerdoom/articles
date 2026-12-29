import { ArticleDraft, ArticleSection, ContentType, ReferenceSource } from "../types";
import { ArticleGenerationInput, LLMProvider, PrognosisDraft, RiskPrognosisGenerationInput } from "./adapter";

const FORMAT_NOTE: Record<ContentType, string> = {
  guide: "",
  comparison: " This piece weighs the leading approaches side by side so you can compare trade-offs directly.",
  listicle: " Structured as a scannable, most-important-point-first list.",
  faq: " Organized around the specific questions teams ask most often, rather than a single narrative.",
  how_to: " Written as a step-by-step walkthrough you can follow directly.",
  other: "",
};

// Added 2026-09-16 alongside the same fix to promptBuilder.ts's title
// instruction -- this hardcoded template used to be the ONLY title mock
// mode could ever produce ("<Topic>: A Practical Guide", every single
// time, for every keyword), which was the single worst offender in the
// "every title looks the same" problem a user flagged across the live
// site. Named audiences instead of the generic "Housing Providers" every
// old title defaulted to. Selection is a deterministic hash of the
// keyword, not Math.random() -- mock mode's whole point is being
// dependency-free and reproducible (see MockProvider's own doc comment),
// so the same keyword should always produce the same title on a re-run.
const TITLE_AUDIENCES = ["Asset Directors", "Retrofit Contractors", "Compliance Teams", "Housing Association Boards", "Asset Managers"];

const TITLE_TEMPLATES: Array<(kw: string, audience: string, org: OrgLike) => string> = [
  (kw, audience) => `${capitalize(kw)}: What ${audience} Need to Know Before Acting`,
  (kw, audience) => `${capitalize(kw)} for ${audience}: Where Most Portfolios Fall Short`,
  (kw, _audience, org) => `Is Your ${capitalize(org.industry)} Portfolio Ready for ${capitalize(kw)}?`,
  (kw) => `${capitalize(kw)} and the Real Cost of Getting It Wrong`,
  (kw, audience) => `What ${audience} Actually Need From ${capitalize(kw)}`,
];

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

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
    const audience = TITLE_AUDIENCES[hashString(kw) % TITLE_AUDIENCES.length];
    const h1 = TITLE_TEMPLATES[hashString(`${kw}::template`) % TITLE_TEMPLATES.length](kw, audience, org);
    const titleTag = h1;
    const referenceSources = brief.referenceSources ?? [];
    // Honest about what mock mode actually does with this -- it used to
    // claim to "expand this into a fuller, structured resource" while
    // silently discarding the pasted content entirely (see
    // referenceExcerpt below for the fix). Real synthesis needs a real
    // LLM (see promptBuilder.ts); this just says what's true either way.
    const referenceNote = referenceSources.length
      ? ` Draws on ${org.name}'s existing writing on the topic, quoted directly below.`
      : "";
    const referenceExcerpt = buildReferenceExcerpt(referenceSources);

    const sectionTopics = [
      `What is ${kw}, and why it matters for ${org.industry}`,
      `Key components of ${kw}`,
      `Common mistakes when approaching ${kw}`,
      `How to evaluate options for ${kw}`,
      `A practical checklist before you act on ${kw}`,
    ];

    const perSectionWords = Math.round(brief.wordCountTarget / (sectionTopics.length + 2));

    // One builder per canonical section angle, not one generic template
    // reused five times with only the heading swapped in. The latter was a
    // second, subtler version of the "reads as repeated paragraphs" bug a
    // user hit in production (2026-08-13, "How data can help tackle damp
    // and mould"): fixing exact-duplicate sentences wasn't enough on its
    // own, because five sections built from the same template still read
    // as the same paragraph copy-pasted with search-and-replace, even once
    // no two sentences were byte-identical. See SECTION_BUILDERS below.
    const sections: ArticleSection[] = sectionTopics.map((heading, i) => ({
      heading,
      content: padToWords(SECTION_BUILDERS[i](kw, secondary, org), perSectionWords),
      proTip:
        i % 2 === 0
          ? `Pro Tip: When dealing with ${kw}, verify the specifics against your own data before generalizing from industry benchmarks.`
          : undefined,
    }));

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
      // Deliberately NOT padded out with invented citations. This used to
      // include three fixed entries pointing at example-research.org,
      // example-standards.org, and example-cases.org -- fabricated URLs
      // that don't resolve to anything, dressed up as "Industry benchmark
      // report" / "standards body guidance" / "Independent case study".
      // A user caught this on a live article and called it exactly what
      // it was: fake sourcing, which is a straightforward violation of
      // this codebase's own "never fabricate evidence" rule (see
      // groundingCheck.ts, the author-byline rule, the dropped chart/
      // screenshot image slots above -- this should have matched that
      // pattern from the start and didn't). The only sources listed now
      // are ones this pipeline can actually stand behind: the user's own
      // supplied reference material. If none is present, sources is empty
      // and the "Named external sources (>=3)" QA check fails, honestly,
      // rather than being papered over -- see qa.ts. That's a real,
      // correct signal: a generic mock-generated article with no research
      // inputs has nothing real to cite yet.
      sources: referenceSources
        .filter((r) => !!r.sourceUrl)
        .slice(0, 3)
        .map((r) => ({ title: `Originally explored in: ${r.title}`, url: r.sourceUrl! })),
      internalLinks: (org.internalPages.length > 0 ? org.internalPages : [`https://${org.domain}/`]).slice(0, 6).map(
        (url, i) => ({ anchor: `learn more about ${secondary[i] || kw}`, url })
      ),
      // Search queries for a real stock photo, resolved later in
      // articleGenerator.ts -- not altText, and not a "chart"/"diagram"/
      // "screenshot" claim. Those three used to be the image slots here,
      // but nothing in this pipeline can honestly produce a data chart
      // (no real dataset behind a generic keyword article -- fabricating
      // one would be exactly the kind of thing groundingCheck.ts and the
      // guardrails elsewhere exist to prevent) or a real product
      // screenshot (this pipeline has no access to Tricity Labs' actual
      // product UI). Two genuine, keyword-relevant contextual photos is
      // what's actually deliverable without inventing something.
      // Queries kept concrete and noun-based on purpose -- a vaguer query
      // like "technology data monitoring" was tried first and a live
      // article surfaced a cybersecurity/hacking stock photo for it
      // (Pexels' semantic match latched onto "monitoring" + "data" as
      // surveillance-adjacent, not "housing tech"). Concrete physical
      // nouns are far less prone to that kind of tonal mismatch.
      images: [
        { query: `${kw} ${org.industry}`.trim(), placement: "after-intro" },
        { query: "smart home energy monitor device", placement: "product-tie-in" },
      ],
      referenceExcerpt,
    };
  }

  /**
   * Deterministic, dependency-free stand-in for the risk-prognosis call --
   * same rationale as generateArticleDraft above: builds prose entirely
   * from the numbers already present in `input.trend`, so it naturally
   * satisfies groundingCheck.ts and the guardrails without ever calling
   * a real model. This is what runs by default (no ANTHROPIC_API_KEY /
   * OPENAI_API_KEY needed) so `blg verity prognosis` is exercisable
   * end-to-end with zero external accounts, same as the article pipeline.
   */
  async generateRiskPrognosis(input: RiskPrognosisGenerationInput): Promise<PrognosisDraft> {
    const { addressRef, trend } = input;
    const worstFactor =
      trend.lastScoredWindow && trend.lastScoredWindow.window.coldAndOccupiedFlagCount > 0
        ? "cold-and-occupied welfare flags"
        : trend.lastScoredWindow && trend.lastScoredWindow.window.pctTimeAboveMouldRiskHumidity > 0
        ? "mould-risk humidity share"
        : "cold-home time share";

    const narrative = [
      `${addressRef} has measured as at-risk for ${trend.consecutiveFailingWindows} consecutive observed month(s), out of ${trend.points.length} months monitored, with a measured trend direction of "${trend.direction}" over that period.`,
      `The pattern is driven primarily by ${worstFactor}, which is commonly associated with elevated risk to occupant comfort and wellbeing if it persists, rather than a one-off cold snap.`,
      `This is a qualitative reading of the measured trend above, not a clinical or engineering assessment of any specific outcome -- the housing association's asset management team should assess remedial options based on this evidence.`,
    ].join(" ");

    return {
      narrative,
      likelyScenariosIfUnaddressed: [
        `If the measured pattern continues, sustained cold-and-occupied conditions of this frequency are commonly associated with increased occupant discomfort and, over time, elevated respiratory/cardiovascular risk factors consistent with general cold-weather health guidance.`,
        `Persistently elevated mould-risk humidity, if it continues at the measured share of readings, is a recognised risk factor for damp/mould development and associated respiratory irritation.`,
        `Without intervention, this property is likely to remain flagged in future reporting windows on the same measured basis, which may affect prioritisation for funding submissions relying on sustained (not just single-window) evidence.`,
      ],
      keyRiskFactors: [
        `${trend.consecutiveFailingWindows} consecutive at-risk month(s)`,
        `longest sustained streak: ${trend.longestFailingStreak} month(s)`,
        `measured trend direction: ${trend.direction}`,
      ],
    };
  }
}

type OrgLike = { industry: string; name: string; products: string[] };

/**
 * One builder per canonical section angle (what-is / components / mistakes
 * / evaluation / checklist), each writing about a genuinely different
 * facet of the topic rather than the same generic paragraph with the
 * heading swapped in. All five used to share one buildParagraphPool()
 * template; that produced technically-non-duplicate but visibly formulaic
 * prose -- the same sentence shape five times over -- which is still what
 * "reads as repeated paragraphs" to a person, even after the exact-string
 * duplication was fixed. Order matches sectionTopics in
 * generateArticleDraft() above; keep the two in sync if either changes.
 */
const SECTION_BUILDERS: Array<(kw: string, secondary: string[], org: OrgLike) => string[]> = [
  // 0. "What is {kw}, and why it matters for {industry}"
  (kw, _secondary, org) => {
    return [
      `${capitalize(kw)}, in plain terms, is the practice of turning what's actually happening in ${org.industry} into evidence you can act on -- not a single tool or one-off audit, but an ongoing discipline.`,
      `Why it matters is mostly about timing: problems that go unmeasured tend to surface only once they're expensive, whereas current data catches them while they're still cheap to fix.`,
      `${capitalize(org.industry)} organizations that get this right treat it as infrastructure -- something running continuously in the background -- rather than a report filed away after the fact.`,

      `The gap most teams underestimate is between "we have data" and "we have data we trust": done properly, this closes that gap with independently measured evidence, not self-reported figures.`,
      `${org.name} exists specifically because that gap is common and expensive -- most of the ${org.industry} organizations it works with already had some of the relevant data, just not in a form anyone could act on.`,
      `None of this requires a large program to start: a handful of representative properties or units, measured properly, tells you more than a portfolio-wide estimate ever will.`,

      `The organizations that struggle most tend to share one trait: the relevant evidence exists, but it lives with a contractor or a third party rather than the housing provider itself.`,
      `That's rarely a data problem so much as an access one -- the numbers exist somewhere, they're just not reaching the people who need to act on them.`,
      `Fixing that access gap is usually cheaper and faster than commissioning new measurement from scratch.`,
    ];
  },
  // 1. "Key components of {kw}"
  (kw, _secondary, org) => {
    return [
      `Break ${kw} down and it typically has three moving parts: the measurement itself, a defined threshold for what counts as a problem, and a route for that finding to reach someone who can act on it.`,
      `Measurement is the part most teams already have some version of; the threshold and the routing are where most implementations actually fall short.`,
      `A named owner is not optional -- without one, findings tend to sit in a dashboard rather than reach a repairs team, a funding submission, or a board report.`,

      `Cadence matters as much as accuracy: a component measured perfectly once a year is less useful than one measured roughly, continuously.`,
      `Independence is worth treating as its own component too, not a property of the others -- evidence produced or verified by the party being assessed carries less weight than evidence someone else can check.`,
      `${capitalize(org.industry)} teams often have the measurement piece covered already through existing surveys; the gap is almost always in the threshold and routing, not the raw data.`,

      `Documentation is the quiet fourth component -- without a record of what was measured, when, and against what threshold, even good data is hard to defend months later.`,
      `None of these four pieces works well in isolation: a threshold with no owner never triggers action, and an owner with no threshold has nothing to act on.`,
      `Getting all four in place at once is rarely realistic -- start with measurement and a named owner, then tighten the threshold and documentation as real cases come through.`,
    ];
  },
  // 2. "Common mistakes when approaching {kw}"
  (kw, _secondary, org) => {
    return [
      `The most common mistake with ${kw} isn't technical -- it's organizational: nobody owns the findings, so they don't reach the team that could act on them.`,
      `A close second is treating it as a one-time project instead of a recurring practice, so the evidence goes stale exactly when it's needed most.`,
      `Over-trusting modelled or estimated figures instead of measured ones is another recurring failure -- the two agree often enough that the gap goes unnoticed until it matters.`,

      `Rolling it out everywhere at once, rather than piloting on a representative subset first, tends to surface integration problems at the worst possible scale.`,
      `Choosing a tool before defining the threshold is a subtler version of the same mistake: it locks in whatever that tool happens to measure well, rather than what the organization actually needs to know.`,
      `${capitalize(org.industry)} teams in particular underestimate how much this depends on groundwork laid earlier -- skipping ahead usually means redoing it later.`,

      `Silence is often mistaken for success: if nobody has flagged a problem in months, that's as likely to mean nobody's monitoring it as it is to mean nothing's wrong.`,
      `Letting this share a single budget line with an unrelated workstream tends to mean whichever one has a louder advocate gets funded, and the other gets deferred indefinitely.`,
      `Most of these are organizational failures, not technical ones -- worth remembering before assuming the fix is a better tool.`,
    ];
  },
  // 3. "How to evaluate options for {kw}"
  (kw, _secondary, org) => {
    return [
      `Start evaluating options for ${kw} with the question of independence: is the evidence produced verifiable by someone other than the party being measured?`,
      `Next, check whether the data is continuous or point-in-time -- a one-off survey and an ongoing feed answer very different questions, even when they're compared as if interchangeable.`,
      `Ask what happens to a finding after it's produced: if there's no clear path from measurement to action, weight that as a real gap, not a detail to fix later.`,

      `${org.name} evaluates its own work by the same standard it recommends: whether ${org.products[0] || "the underlying data"} would hold up as evidence to a regulator or funder, not just internally.`,
      `Cost comparisons are frequently done on price-per-unit alone; the more useful comparison is cost per defensible decision, which rarely gets measured at all.`,
      `Ask for a reference customer running this at a comparable scale, not just a pilot -- most of the failure modes worth knowing about only show up after month three, not week one.`,

      `Data portability is worth checking before signing anything: if a provider's evidence can't be exported and handed to a regulator or a different system later, that's a cost to weigh now, not after.`,
      `Coverage of any adjacent workstream is worth checking explicitly too -- a tool that handles this well but ignores everything around it usually creates a second procurement a year later.`,
      `None of this needs to be exhaustive up front -- a shortlist of two or three options, checked against these questions, is enough to make a defensible choice.`,
    ];
  },
  // 4. "A practical checklist before you act on {kw}"
  (kw, _secondary, _org) => {
    return [
      `Before acting on ${kw}, confirm there's a named owner -- not a team, a person -- with authority to act on what the evidence shows.`,
      `Confirm the data behind it is current, not modelled: if the most recent figure is more than a review cycle old, treat it as a starting point, not a conclusion.`,
      `Write down the assumptions behind the decision, not just the decision itself -- that's what makes it defensible later, to a regulator, a funder, or a future version of the same team.`,

      `Pilot on a representative subset before rolling out portfolio-wide; problems that don't show up on ten properties often show up on the first thousand.`,
      `Set a review date before acting, not after -- decisions made without one tend to quietly outlive the conditions that justified them.`,
      `Confirm the evidence would still hold up if the person who gathered it left the organization tomorrow -- if the answer is no, the process depends on a person rather than a system.`,

      `Sanity-check the numbers against a small manual sample before trusting them at scale; a systematic error is far more common than an unlucky one-off.`,
      `Confirm someone outside the immediate team has reviewed the plan -- a second, less invested set of eyes catches gaps a close-in team tends to miss.`,
      `None of these steps takes long individually; skipping them is what tends to be expensive later, not doing them.`,
    ];
  },
];

/**
 * Joins sentences from the pool until the target word count is reached --
 * but never loops back over the pool a second time. A small, fixed pool
 * cycling past its own end is what silently produced word-for-word
 * repeated paragraphs in production (same sentence, twice, in one
 * section). Running out of unique material and returning a shorter
 * section is the honest failure mode: it's visible (trips the "Word count
 * within target range" QA check) rather than silently shipping duplicated
 * text. See SECTION_BUILDERS above for per-section pool sizing.
 *
 * Groups every PARAGRAPH_SIZE sentences into their own paragraph
 * (blank-line-separated) instead of joining everything into one long
 * block. SECTION_BUILDERS' arrays are written in groups of three for
 * exactly this reason -- a live article this shipped as one unbroken
 * 150+ word paragraph per section, which a user correctly flagged as
 * "atrocious" formatting: real writing breaks, this didn't.
 */
const PARAGRAPH_SIZE = 3;

function padToWords(sentences: string[], targetWords: number): string {
  const kept: string[] = [];
  let words = 0;
  for (const s of sentences) {
    if (words >= targetWords) break;
    kept.push(s);
    words += s.split(/\s+/).length;
  }

  const paragraphs: string[] = [];
  for (let i = 0; i < kept.length; i += PARAGRAPH_SIZE) {
    paragraphs.push(kept.slice(i, i + PARAGRAPH_SIZE).join(" "));
  }
  return paragraphs.join("\n\n");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Pulls 1-2 genuinely real sentences, verbatim, out of the first
 * user-supplied reference source -- not a summary, not a paraphrase, not
 * a synthesis (mock mode can't do any of those honestly; only a real LLM
 * can, and does, via promptBuilder.ts). Prefers the opening of the piece:
 * that's usually where a real article states its actual point, and taking
 * the first qualifying sentences (in original order) avoids the editorial
 * judgment call of cherry-picking a "best" line out of context, which
 * risks misrepresenting what the source actually said. Sentences under 8
 * words are skipped -- too likely to be a fragment or a heading that reads
 * as nonsense on its own once quoted out of its surrounding structure.
 */
function buildReferenceExcerpt(
  sources: ReferenceSource[]
): { quote: string; sourceTitle: string; sourceUrl?: string } | undefined {
  const source = sources[0];
  if (!source?.content?.trim()) return undefined;

  const sentences = source.content
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 8 && s.split(/\s+/).length <= 60);

  if (sentences.length === 0) return undefined;

  const quote = sentences.slice(0, 2).join(" ");
  return { quote, sourceTitle: source.title, sourceUrl: source.sourceUrl };
}

