import { jsonrepair } from "jsonrepair";

/**
 * Extracts and parses a JSON object out of raw LLM text, tolerating the
 * kind of small syntax slips LLMs occasionally produce -- most commonly
 * an unescaped double-quote inside a string value (e.g. a section
 * discussing the word "independent" in quotes), which breaks strict
 * JSON.parse with a confusing error like "Expected double-quoted property
 * name" pointing at some unrelated-looking spot deep in the document.
 *
 * This happened for real, twice, on paid Anthropic calls in this project
 * (once as truncation, once as this exact escaping issue) -- jsonrepair
 * is a fallback for genuinely malformed output, not a substitute for
 * getting the prompt right, so strict parsing is always tried first and a
 * clean response never touches the repair path at all.
 */
/**
 * `validate`, if provided, is called on whatever successfully parses --
 * from either the strict path or the repair path -- and should throw if
 * the result doesn't actually look complete/usable. This matters
 * specifically for the repair path: jsonrepair can turn malformed JSON
 * into something that parses without error while having silently guessed
 * away real content (see articleDraftValidation.ts for the concrete case
 * this caught). Without a validator, "parsed successfully" and "got a
 * usable result" are wrongly treated as the same thing.
 */
export function parseJsonLoose<T>(rawText: string, validate?: (value: T) => void): T {
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("No JSON object found in the response text.");
  }
  const candidate = jsonMatch[0];

  let result: T;
  try {
    result = JSON.parse(candidate) as T;
  } catch (strictError) {
    try {
      const repaired = jsonrepair(candidate);
      result = JSON.parse(repaired) as T;
    } catch (repairError) {
      throw new Error(
        `JSON failed to parse even after attempting automatic repair. ` +
          `Original error: ${(strictError as Error).message}. ` +
          `Repair attempt error: ${(repairError as Error).message}. ` +
          `First 200 chars: ${JSON.stringify(rawText.slice(0, 200))}`
      );
    }
  }

  if (validate) validate(result); // throws on an incomplete/wrong-shaped result, from either path above
  return result;
}
