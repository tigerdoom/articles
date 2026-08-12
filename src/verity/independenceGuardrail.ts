import { GuardrailCheckResult } from "./types";

/**
 * Protects the one thing Tricity Labs' whole commercial pitch rests on:
 * "no retrofit delivery interest, no financial interest in the outcome"
 * (tricitylabs.com FAQ). A Verified Case Study is generated FOR a
 * contractor's use, using Tricity Labs' measured data — the moment its
 * language shifts from "here is what was measured" to "we recommend this
 * contractor," Tricity Labs has quietly become exactly the kind of
 * conflicted evidence-provider its own trust argument is built to
 * disqualify. This check exists to catch that before a document ever
 * reaches "ready_for_review."
 *
 * Deliberately blunt phrase-matching, not sentiment analysis — same
 * reasoning as groundingCheck.ts: a false positive costs a human one
 * re-read, a false negative costs the independence claim.
 */
const BANNED_PATTERNS: RegExp[] = [
  /\bwe recommend\b/i,
  /\bhighly recommend(ed)?\b/i,
  /\bwe endorse\b/i,
  /\b(the )?best (choice|contractor|option|company|provider)\b/i,
  /\btop[- ]rated\b/i,
  /\bindustry[- ]leading\b/i,
  /\bworld[- ]class\b/i,
  /\bguaranteed results\b/i,
  /\bexceptional (service|work|results)\b/i,
  /\boutstanding (service|work|results)\b/i,
  /\bexcellent (service|work|results|contractor)\b/i,
  /\bproven (best|leader)\b/i,
  /\bno better (option|choice|contractor)\b/i,
  /\byou should (choose|hire|use)\b/i,
  /\bunmatched (quality|service|expertise)\b/i,
  /\bsuperior (to|quality|workmanship)\b/i,
];

export function checkIndependenceGuardrail(renderedText: string): GuardrailCheckResult {
  const flagged: string[] = [];
  for (const pattern of BANNED_PATTERNS) {
    const match = renderedText.match(pattern);
    if (match) flagged.push(match[0]);
  }
  return { passed: flagged.length === 0, flaggedPhrases: flagged };
}
