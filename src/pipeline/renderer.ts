import { ArticleDraft, AuthorProfile, OrgProfile } from "../types";
import { COMPANY_LEGAL_NOTICE } from "../legalNotice";
import { slugify } from "../textSlug";

/**
 * Phase 1, structuring pass: renders the validated ArticleDraft JSON into
 * the fixed template from BLG_Build_Spec.docx Section 4.2 — BLUF, three
 * things, key-takeaways table, TOC, H2 sections with Pro Tips, product
 * tie-in, sources, and a JSON-LD block. Nothing about this step is
 * AI-generated; it's a deterministic formatter so the structure can never
 * silently drift from the checklist.
 */
export function renderMarkdown(draft: ArticleDraft, org: OrgProfile, author?: AuthorProfile): string {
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
      const body = s.content;
      const proTip = s.proTip ? `\n\n**${s.proTip}**` : "";
      return `${heading}\n\n${body}${proTip}`;
    })
    .join("\n\n---\n\n");

  const productTieInMd = `### ${draft.productTieIn.heading}\n\n${draft.productTieIn.content}`;

  const sourcesMd = draft.sources.map((s) => `- [${s.title}](${s.url})`).join("\n");

  const internalLinksInline = draft.internalLinks
    .map((l) => `[${l.anchor}](${l.url})`)
    .join(", ");

  const imagesMd = draft.images
    .map((img) => `![${img.altText}](/images/placeholder-${slugify(img.altText)}.png)`)
    .join("\n\n");

  return `# ${draft.title}

${bylineMd}${draft.bluf}

**Three things to know:**

${draft.threeThings.map((t) => `- ${t}`).join("\n")}

---

### Key Takeaways

${takeawaysTable}

---

### Table of Contents

${toc}

---

${sectionsMd}

---

${productTieInMd}

Related reading: ${internalLinksInline}

${imagesMd}

---

### Sources

${sourcesMd}

---

*${COMPANY_LEGAL_NOTICE}*
`;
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
