/**
 * Proof that the two automated gates actually block bad output, not just
 * "should" block it. Not part of the CLI -- a one-off verification script.
 */
import { checkGrounding } from "./src/verity/groundingCheck";
import { checkIndependenceGuardrail } from "./src/verity/independenceGuardrail";

console.log("--- Grounding check: a fabricated number that isn't in the insights object ---");
const fakeInsights = { avgIndoorTempC: 19.4, pctTimeBelow18C: 0 };
const textWithFabrication = "The property averaged 19.4°C, and independent assessors confirm this is a 250% improvement.";
console.log(JSON.stringify(checkGrounding(textWithFabrication, fakeInsights), null, 2));

console.log("\n--- Independence guardrail: endorsement language in case-study-style text ---");
const salesyText = "Based on these results, we highly recommend this contractor -- they are clearly the best choice for any housing association.";
console.log(JSON.stringify(checkIndependenceGuardrail(salesyText), null, 2));
