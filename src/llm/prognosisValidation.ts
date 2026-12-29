import { PrognosisDraft } from "./adapter";

/**
 * Same reasoning as articleDraftValidation.ts: catches a jsonrepair
 * "successful" parse that's silently missing or malformed a field, so it
 * gets treated as a parse failure (and retried) rather than handing a
 * half-empty prognosis downstream to groundingCheck.ts / the guardrails.
 * Not full schema validation -- just enough to catch "this clearly isn't
 * a usable PrognosisDraft."
 */
export function assertValidPrognosisDraft(value: unknown): asserts value is PrognosisDraft {
  if (!value || typeof value !== "object") {
    throw new Error("Parsed result is not an object (failed to parse into a usable PrognosisDraft).");
  }
  const d = value as Partial<PrognosisDraft>;

  const problems: string[] = [];
  if (typeof d.narrative !== "string" || d.narrative.trim().length === 0) problems.push("narrative");
  if (!Array.isArray(d.likelyScenariosIfUnaddressed) || d.likelyScenariosIfUnaddressed.length === 0)
    problems.push("likelyScenariosIfUnaddressed");
  if (!Array.isArray(d.keyRiskFactors) || d.keyRiskFactors.length === 0) problems.push("keyRiskFactors");

  if (problems.length > 0) {
    throw new Error(
      `Parsed JSON is missing or has an invalid shape for: ${problems.join(", ")}. This usually means the response was truncated or malformed rather than a code bug here (possibly a JSON repair that "succeeded" by dropping content -- see jsonExtract.ts).`
    );
  }
}
