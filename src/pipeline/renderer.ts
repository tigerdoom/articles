import { ArticleDraft, AuthorProfile, OrgProfile, ResolvedImage } from "../types";
import { slugify } from "../textSlug";

/**
 * A real bug found in production: a section's prose came back from the
 * LLM with a paragraph indented a few spaces (likely trying to visually
 * set it apart -- see promptBuilder.ts's new multi-paragraph instruction).
 * Markdown treats any line indented 4+ spaces after a blank line as an
 * INDENTED CODE BLOCK, so `marked` rendered that paragraph inside a
 * `<pre>`, which doesn't wrap -- exactly the "text broken out of its
 * container" a user reported. There's never a legitimate reason for a
 * leading-whitespace line in this codebase's prose (no code samples are
 * ever part of these articles), so this strips it unconditionally rather
 * than trusting the model not to do it again -- same "verify the output,
 * don't just trust the prompt" reasoning as qa.ts's duplicateSentenceCheck
 * and paragraphBreaksCheck.
 */
function normalizeParagraphs(content: string): string {
  return content
    .split("\n")
    .map((line) => line.replace(/^[ \t]+/, ""))
    .join("\n");
}

/**
 * Phase 1, structuring pass: renders the validated ArticleDraft JSON into
 * the fixed template from BLG_Build_Spec.docx Section 4.2 — BLUF, three
 * things, key-takeaways table, TOC, H2 sections with Pro Tips, product
 * tie-in, sources, and a JSON-LD block. Nothing about this step is
 * AI-generated; it's a deterministic formatter so the structure can never
 * silently drift from the checklist.
 */
export function renderMarkdown(
  draft: ArticleDraft,
  org: OrgProfile,
  author?: AuthorProfile,
  resolvedImages: ResolvedImage[] = []
): string {
  // E-E-A-T byline: only rendered when a real author is configured for
  // the org (via `blg set-authors`) -- never a fabricated name. See
  // AuthorProfile's doc comment in types.ts.
  const bylineMd = author
    ? `*By ${author.name}, ${author.title}${author.credentials ? ` — ${author.credentials}` : ""}*\n\n`
    : "";

  const toc = draft.sections
    .map((s) => `- [${s.heading}](#${slugify(s.heading)})`)
    .concat(`- [${draft.productTieIn.heading}](#${slugify(draft.productTieIn.heading)})`)
    .concat("- [Sources](#sources)")
    .join("\n");

  const takeawaysTable = [
    "| Point | Detail |",
    "| --- | --- |",
    ...draft.keyTakeaways.map((k) => `| ${k.point} | ${k.detail} |`),
  ].join("\n");

  const sectionsMd = draft.sections
    .map((s) => {
      const heading = `### ${s.heading}`;
      const body = normalizeParagraphs(s.content);
      const proTip = s.proTip ? `\n\n**${s.proTip}**` : "";
      return `${heading}\n\n${body}${proTip}`;
    })
    .join("\n\n---\n\n");

  const productTieInMd = `### ${draft.productTieIn.heading}\n\n${normalizeParagraphs(draft.productTieIn.content)}`;

  const sourcesMd = draft.sources.map((s) => `- [${s.title}](${s.url})`).join("\n");

  const internalLinksInline = draft.internalLinks
    .map((l) => `[${l.anchor}](${l.url})`)
    .join(", ");

  // Only ever real, already-downloaded photos -- see
  // src/images/resolveImages.ts. No placeholder path is ever written here;
  // an ImageRef that didn't resolve to a real photo just isn't rendered,
  // same principle as an org with no configured author getting no byline
  // rather than a fabricated one.
  //
  // Positioned by each image's own `placement` field, not dumped together
  // as one block before Sources -- a user caught exactly that on a live
  // article ("images ... not in any context and at the foot of the
  // article, which makes it worse") and was right: `placement` existed on
  // ResolvedImage from the start but nothing here ever actually read it.
  // Anything with a placement this template doesn't recognize still
  // renders, at the end, rather than silently vanishing.
  const renderImage = (img: ResolvedImage): string => {
    const providerLabel = img.provider === "pexels" ? "Pexels" : img.provider === "unsplash" ? "Unsplash" : "Pixabay";
    // Unsplash's API Terms require linking unsplash.com itself, not just
    // the photographer -- see unsplashProvider.ts. Pexels/Pixabay have no
    // such requirement, so their label stays plain text, unchanged from
    // before this branch existed.
    const providerText =
      img.provider === "unsplash" ? `[${providerLabel}](https://unsplash.com/?utm_source=tricitylabs_blg&utm_medium=referral)` : providerLabel;
    // photographerUrl is Unsplash-only (see ResolvedImage) -- Pexels/Pixabay
    // credits stay plain text as before.
    const photographerText = img.photographer && img.photographerUrl ? `[${img.photographer}](${img.photographerUrl})` : img.photographer;
    const credit =
      img.photographer || img.sourceUrl
        ? `\n*Photo${photographerText ? ` by ${photographerText}` : ""} via ${providerText}${img.sourceUrl ? ` ([source](${img.sourceUrl}))` : ""}*`
        : "";
    return `![${img.altText}](${img.url})${credit}`;
  };
  const imagesFor = (placement: string) => resolvedImages.filter((img) => img.placement === placement);
  const knownPlacements = new Set(["after-intro", "product-tie-in"]);
  const afterIntroMd = imagesFor("after-intro").map(renderImage).join("\n\n");
  const productTieInImagesMd = imagesFor("product-tie-in").map(renderImage).join("\n\n");
  const leftoverImagesMd = resolvedImages
    .filter((img) => !knownPlacements.has(img.placement))
    .map(renderImage)
    .join("\n\n");

  // A real, verbatim quote from reference material the user pasted in --
  // see ArticleDraft.referenceExcerpt's doc comment for why this exists.
  // Placed early and prominently (right after "Three things to know"), not
  // buried, since the whole point is proving the pasted content actually
  // went somewhere rather than being silently discarded.
  const referenceExcerptMd = draft.referenceExcerpt
    ? `> ${draft.referenceExcerpt.quote}\n>\n> — ${
        draft.referenceExcerpt.sourceUrl
          ? `[${draft.referenceExcerpt.sourceTitle}](${draft.referenceExcerpt.sourceUrl})`
          : draft.referenceExcerpt.sourceTitle
      }\n\n`
    : "";

  // A real "about the org" context statement, not the full legal notice --
  // a user pointed out the legal notice (registered company name, number,
  // office address) is already in the site-wide footer via layout() below,
  // so repeating it verbatim at the end of every single article was pure
  // redundancy, not a second place it was actually needed. Reuses the
  // org's already-configured, human-written author bio (see AuthorProfile
  // in types.ts) rather than inventing new copy -- same "no author
  // configured means no byline, not a fabricated one" principle as
  // bylineMd above: no bio configured means this section is simply
  // omitted, not filled with a guessed description of the company.
  const aboutOrgMd = author?.bio
    ? `\n\n---\n\n### About ${org.name}\n\n${author.bio}`
    : "";

  return `# ${draft.title}

${bylineMd}${draft.bluf}

${afterIntroMd ? `${afterIntroMd}\n\n` : ""}**Three things to know:**

${draft.threeThings.map((t) => `- ${t}`).join("\n")}

${referenceExcerptMd}---

### Key Takeaways

${takeawaysTable}

---

### Table of Contents

${toc}

---

${sectionsMd}

---

${productTieInMd}

${productTieInImagesMd ? `${productTieInImagesMd}\n\n` : ""}Related reading: ${internalLinksInline}

${leftoverImagesMd ? `${leftoverImagesMd}\n\n` : ""}---

### Sources

${sourcesMd}
${aboutOrgMd}`;
}

export function buildJsonLd(draft: ArticleDraft, org: OrgProfile, author?: AuthorProfile): string {
  // A named Person author (with jobTitle) is a stronger E-E-A-T signal to
  // both search engines and AI answer engines than an Organization-only
  // byline. Falls back to Organization when no real author is configured
  // -- never a fabricated Person.
  const authorNode = author
    ? { "@type": "Person", name: author.name, jobTitle: author.title, url: author.linkedinUrl }
    : { "@type": "Organization", name: org.name, url: `https://${org.domain}` };

  const json = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: draft.title,
    description: draft.bluf,
    author: authorNode,
    publisher: { "@type": "Organization", name: org.name },
    citation: draft.sources.map((s) => s.url),
  };
  return JSON.stringify(json, null, 2);
}
