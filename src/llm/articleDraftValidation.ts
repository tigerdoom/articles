import { ArticleDraft } from "../types";

/**
 * Guards against a real failure mode found while testing the jsonrepair
 * fallback in jsonExtract.ts: repair can turn genuinely malformed JSON
 * into something that parses *successfully* while silently dropping or
 * truncating fields (it can only guess how to close a broken string, not
 * recover content that guess throws away). Without this check, a
 * "successful" parse could still hand a half-empty draft downstream,
 * where it either crashes on a missing field or -- worse -- quietly
 * produces a broken article that passes nothing meaningfully.
 *
 * This isn't full schema validation, just enough to catch "this clearly
 * isn't a complete ArticleDraft" so it gets treated as a parse failure
 * and retried, the same as a truncated or malformed response.
 */
export function assertValidArticleDraft(value: unknown): asserts value is ArticleDraft {
  if (!value || typeof value !== "object") {
    throw new Error("Parsed result is not an object (failed to parse into a usable ArticleDraft).");
  }
  const d = value as Partial<ArticleDraft>;

  const problems: string[] = [];
  if (typeof d.title !== "string" || d.title.length === 0) problems.push("title");
  if (typeof d.bluf !== "string" || d.bluf.length === 0) problems.push("bluf");
  if (!Array.isArray(d.threeThings) || d.threeThings.length === 0) problems.push("threeThings");
  if (!Array.isArray(d.keyTakeaways) || d.keyTakeaways.length === 0) problems.push("keyTakeaways");
  if (!Array.isArray(d.sections) || d.sections.length === 0) problems.push("sections");
  if (!d.productTieIn || typeof d.productTieIn.content !== "string") problems.push("productTieIn");
  // Array-ness only, not non-empty -- an empty sources array is the
  // correct, expected shape when no reference material or community
  // questions were supplied (see promptBuilder.ts: the model is
  // explicitly told not to invent citations). Requiring length > 0 here
  // would flag that honest, correct response as "malformed" and force a
  // retry -- which would just pressure the model into fabricating a
  // source on the next attempt to stop tripping this check.
  if (!Array.isArray(d.sources)) problems.push("sources");
  if (!Array.isArray(d.internalLinks) || d.internalLinks.length === 0) problems.push("internalLinks");
  if (!Array.isArray(d.images) || d.images.length === 0) problems.push("images");

  if (problems.length > 0) {
    throw new Error(
      `Parsed JSON is missing or has an invalid shape for: ${problems.join(", ")}. This usually means the response was truncated or malformed rather than a code bug here (possibly a JSON repair that "succeeded" by dropping content -- see jsonExtract.ts).`
    );
  }
}
