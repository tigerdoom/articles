import { GroundingCheckResult } from "./types";

/**
 * Every number that appears in a board report, funding submission, or
 * case study has to trace back to something computed in insights.ts —
 * that's the entire trust argument for these documents. This check
 * extracts every number-looking token from the rendered text and rejects
 * the document if any of them can't be found among the numbers actually
 * present in the insights object that generated it.
 *
 * This is deliberately strict and a little dumb (string-matching, not
 * semantic understanding) on purpose: a false positive just means a
 * human reviews one extra flagged number, which is a cheap failure mode.
 * A false negative — a hallucinated number reaching a board paper — is
 * not.
 */
export function checkGrounding(renderedText: string, insightsObj: unknown, extraAllowedNumbers: string[] = []): GroundingCheckResult {
  const allowed = collectAllowedNumberStrings(insightsObj);
  for (const n of extraAllowedNumbers) allowed.add(n);
  // Fixed reference constants that appear in every Verity narrative by
  // design (WHO cold threshold, mould-risk humidity threshold, the BS
  // 40101 standard number) — these are domain knowledge baked into the
  // templates, not computed from a specific dataset, so they're allowed
  // globally rather than needing to trace to insights.
  for (const c of ["18", "70", "40101"]) allowed.add(c);

  const found = extractNumbers(renderedText);
  const ungrounded = found.filter((n) => !isAllowed(n, allowed));

  return { passed: ungrounded.length === 0, ungroundedNumbers: Array.from(new Set(ungrounded)) };
}

function isAllowed(token: string, allowed: Set<string>): boolean {
  const stripped = token.replace(/^[+-]/, "");
  return allowed.has(token) || allowed.has(stripped);
}

/**
 * Exported so callers can pre-tokenize incidental strings that aren't
 * part of the insights object but will legitimately appear in rendered
 * text — e.g. a human-supplied address reference like "Property 2".
 */
export function extractNumbers(text: string): string[] {
  // Avoid matching digits embedded in identifiers like "project_1" or "prop_2".
  const re = /(?<![A-Za-z_])[-+]?\d+(?:\.\d+)?(?![A-Za-z_])/g;
  return text.match(re) || [];
}

function collectAllowedNumberStrings(obj: unknown, out: Set<string> = new Set()): Set<string> {
  if (obj === null || obj === undefined) return out;
  if (typeof obj === "number" && Number.isFinite(obj)) {
    addNumberVariants(obj, out);
    return out;
  }
  if (typeof obj === "string") {
    // Dates (window.start/end, timestamps) and other string fields can
    // contain number-shaped substrings (e.g. "2026-05-01T...") that will
    // reappear in rendered text via the same string, just reformatted
    // (e.g. sliced to "2026-05-01"). Extract with the same tokenizer used
    // against the rendered text so both sides tokenize identically.
    for (const tok of extractNumbers(obj)) out.add(tok);
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectAllowedNumberStrings(item, out);
    return out;
  }
  if (typeof obj === "object") {
    for (const v of Object.values(obj as Record<string, unknown>)) collectAllowedNumberStrings(v, out);
    return out;
  }
  return out;
}

function addNumberVariants(n: number, out: Set<string>): void {
  const abs = Math.abs(n);
  const variants = [n.toString(), abs.toString(), n.toFixed(0), abs.toFixed(0), n.toFixed(1), abs.toFixed(1)];
  if (n > 0) variants.push(`+${n.toFixed(1)}`, `+${n.toFixed(0)}`);
  for (const v of variants) out.add(v);
}
