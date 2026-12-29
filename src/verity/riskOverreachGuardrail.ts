import { GuardrailCheckResult } from "./types";

/**
 * Companion to independenceGuardrail.ts, for the one new place in this
 * codebase where an LLM is asked to write something forward-looking about
 * a specific tenant's home ("likely scenario if unaddressed" --
 * narrativeGenerator.ts's generateRiskPrognosis). That's a materially
 * different risk than article prose: overstated certainty here reads as
 * a prediction or a medical/engineering diagnosis Tricity Labs isn't
 * qualified to make and the underlying data can't support (a measured
 * trend over a few months is evidence of a pattern, not a forecast).
 *
 * Same blunt phrase-matching philosophy as independenceGuardrail.ts: a
 * false positive costs a human one re-read of hedged-but-flagged
 * phrasing; a false negative puts an overstated claim in front of a
 * board. Cheap failure mode chosen deliberately.
 */
const BANNED_PATTERNS: RegExp[] = [
  /\bwill (cause|result in|lead to|develop|become|die|worsen)\b/i,
  /\bguarantee(s|d)?\b/i,
  /\bcertain(ly)? (to|will)\b/i,
  /\b(is|are) (definitely|inevitably|certainly)\b/i,
  /\bwithout (a )?doubt\b/i,
  /\b100% (certain|sure)\b/i,
  /\bdiagnos(e|is|ed|ing)\b/i,
  /\bmedical (emergency|condition)\b/i,
  /\bmust act (immediately|now)\b/i,
  /\bwe predict\b/i,
];

export function checkRiskOverreachGuardrail(renderedText: string): GuardrailCheckResult {
  const flagged: string[] = [];
  for (const pattern of BANNED_PATTERNS) {
    const match = renderedText.match(pattern);
    if (match) flagged.push(match[0]);
  }
  return { passed: flagged.length === 0, flaggedPhrases: flagged };
}
