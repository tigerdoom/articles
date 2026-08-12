import { ArticleDraft, QACheck, QAReport } from "../types";
import { COMPANY_LEGAL_NOTICE } from "../legalNotice";

/**
 * Phase 1, QA gate. This is the actual guardrail: it is the only thing in
 * this codebase with the authority to move an article from "draft" to
 * "qa_passed". Every check maps 1:1 to a row in BLG_Build_Spec.docx
 * Section 4.2's article structure checklist, so a failing article always
 * points back at a specific, named requirement — never a vague "looks
 * off". A plagiarism/fact-check check is stubbed (no third-party API
 * wired up) but kept as a named, visible check rather than silently
 * omitted, so nobody mistakes "not implemented" for "passed".
 */
export function runQA(draft: ArticleDraft, renderedMarkdown: string, wordCountTarget: number, hasAuthor = false): QAReport {
  const wordCount = countWords(renderedMarkdown);
  const internalLinkCount = draft.internalLinks.length;
  const externalLinkCount = draft.sources.length; // sources double as external citations here
  const imageCount = draft.images.length;

  const checks: QACheck[] = [
    boolCheck(
      "BLUF opening present",
      draft.bluf.trim().length >= 40,
      `bluf length = ${draft.bluf.trim().length} chars (need >= 40)`
    ),
    boolCheck(
      "Three things to know (>=3)",
      draft.threeThings.length >= 3,
      `count = ${draft.threeThings.length}`
    ),
    boolCheck(
      "Key Takeaways table (>=4 rows)",
      draft.keyTakeaways.length >= 4,
      `rows = ${draft.keyTakeaways.length}`
    ),
    boolCheck(
      "At least 5 H2/H3 sections",
      draft.sections.length >= 5,
      `sections = ${draft.sections.length}`
    ),
    boolCheck(
      "At least one Pro Tip callout",
      draft.sections.some((s) => !!s.proTip),
      `sections with proTip = ${draft.sections.filter((s) => s.proTip).length}`
    ),
    boolCheck(
      "Named external sources (>=3)",
      draft.sources.length >= 3,
      `sources = ${draft.sources.length}`
    ),
    boolCheck(
      "All sources have a URL",
      draft.sources.every((s) => !!s.url && /^https?:\/\//.test(s.url)),
      draft.sources.filter((s) => !s.url).map((s) => s.title).join(", ") || "ok"
    ),
    boolCheck(
      "Internal links present (>=3)",
      draft.internalLinks.length >= 3,
      `internal links = ${draft.internalLinks.length}`
    ),
    boolCheck(
      "All images have non-empty alt text",
      draft.images.every((img) => img.altText.trim().length > 0),
      `images = ${draft.images.length}`
    ),
    boolCheck(
      "Product tie-in section present",
      draft.productTieIn.content.trim().length >= 40,
      `tie-in length = ${draft.productTieIn.content.trim().length} chars`
    ),
    wordCountCheck(wordCount, wordCountTarget),
    titleTagLengthCheck(draft.titleTag || draft.title),
    boolCheck(
      "Company legal notice present",
      renderedMarkdown.includes(COMPANY_LEGAL_NOTICE),
      renderedMarkdown.includes(COMPANY_LEGAL_NOTICE)
        ? "ok"
        : `missing required notice: "${COMPANY_LEGAL_NOTICE}"`
    ),
    {
      name: "Author byline present (E-E-A-T)",
      passed: hasAuthor,
      detail: hasAuthor
        ? "ok"
        : "No author configured for this org yet -- run `blg set-authors` with real name/credentials. Non-blocking: an article with no byline is fine, one with a fabricated byline is not, so this is never auto-filled.",
      blocking: false,
    },
    stubCheck(
      "Plagiarism / originality check",
      "No third-party plagiarism API is wired up in this prototype (see README Phase 1 limitations). Non-blocking: shown as outstanding, not silently marked as passed, and not currently required to approve an article."
    ),
  ];

  const passed = checks.filter((c) => c.blocking !== false).every((c) => c.passed);

  return { passed, checks, wordCount, internalLinkCount, externalLinkCount, imageCount };
}

function boolCheck(name: string, passed: boolean, detail: string): QACheck {
  return { name, passed, detail };
}

/**
 * Non-blocking: a title tag outside the ~50-60 char sweet spot still gets
 * indexed fine, Google just truncates or rewrites it in the SERP -- worth
 * flagging, not worth failing the article over.
 */
function titleTagLengthCheck(titleTag: string): QACheck {
  const len = titleTag.length;
  const passed = len >= 30 && len <= 65;
  return {
    name: "Title tag length within SEO range (approx. 50-60 chars)",
    passed,
    detail: `length = ${len} chars`,
    blocking: false,
  };
}

function wordCountCheck(actual: number, target: number): QACheck {
  const low = target * 0.7;
  const high = target * 1.4;
  const passed = actual >= low && actual <= high;
  return {
    name: "Word count within target range",
    passed,
    detail: `actual = ${actual}, target = ${target} (range ${Math.round(low)}-${Math.round(high)})`,
  };
}

/**
 * A check that is intentionally never "passed" — it exists so the report
 * always shows this requirement as outstanding rather than omitting it.
 */
function stubCheck(name: string, detail: string): QACheck {
  return { name, passed: false, detail, blocking: false };
}

function countWords(markdown: string): number {
  return markdown
    .replace(/[#*_>`|-]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}
