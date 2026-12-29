/**
 * Proof for the new duplicate-content / AI-probability checks (see
 * src/qa/originalityAdapter.ts), mirroring guardrail_proof.ts and
 * budget_proof.ts: demonstrates the actual behavior rather than asserting
 * it in prose. No real Copyscape/Originality.ai request is made anywhere
 * in this script -- neither service was available to test against with a
 * live account in this session, so what's proven here is (1) the default
 * (unconfigured) behavior matches the old stub exactly, and (2) the
 * shared budget guard actually blocks a Copyscape-estimated spend before
 * it happens, using Copyscape's own published per-word pricing formula.
 * The live HTTP request/response parsing in copyscapeProvider.ts and
 * originalityAiProvider.ts is "wired but inert until a key is set," same
 * as anthropicProvider.ts/openaiProvider.ts -- see those files' comments.
 */
import { getConfiguredDuplicateContentProvider, getConfiguredAiProbabilityProvider } from "./src/qa/originalityAdapter";
import { recordUsage, assertWithinBudget, getUsageSummary, BudgetExceededError } from "./src/llm/usageTracker";

async function main() {
  console.log("--- Unconfigured environment: duplicate-content check ---");
  delete process.env.ORIGINALITY_PROVIDER;
  delete process.env.COPYSCAPE_USERNAME;
  delete process.env.COPYSCAPE_API_KEY;
  const dup = await getConfiguredDuplicateContentProvider().checkDuplicateContent("Some article text.");
  console.log(JSON.stringify(dup, null, 2));
  if (dup.configured || !dup.passed) {
    console.log("BUG: an unconfigured environment must be configured=false, passed=true (non-blocking).");
  } else {
    console.log("Correct: matches the pre-existing stub's non-blocking 'outstanding' behavior exactly.");
  }

  console.log("\n--- Unconfigured environment: AI-probability check ---");
  delete process.env.ORIGINALITY_API_KEY;
  const ai = await getConfiguredAiProbabilityProvider().checkAiProbability("Some article text.");
  console.log(JSON.stringify(ai, null, 2));

  console.log("\n--- Explicit ORIGINALITY_PROVIDER=bogus is rejected, not silently ignored ---");
  process.env.ORIGINALITY_PROVIDER = "bogus";
  try {
    getConfiguredDuplicateContentProvider();
    console.log("BUG: should have thrown on an unknown provider name.");
  } catch (e) {
    console.log("Correctly rejected:", (e as Error).message);
  }
  delete process.env.ORIGINALITY_PROVIDER;

  // --- Shared budget guard ---
  // Copyscape's own published rate (copyscape.com/api-guide.php): 3c for
  // the first 200 words, +1c per additional 100 words. A ~2,400-word
  // article (this pipeline's typical target) costs 3c + 22*1c = $0.25.
  console.log("\n--- Shared budget guard: one prior LLM call, then a Copyscape-sized estimate ---");
  recordUsage({ provider: "anthropic", model: "claude-sonnet-5", task: "article_draft", inputTokens: 900, outputTokens: 3400 });
  process.env.BLG_MONTHLY_BUDGET_USD = "0.20"; // already spent ~$0.05 on the LLM call above; a $0.25 Copyscape check should not fit
  console.log("Ledger before the Copyscape-sized estimate:", JSON.stringify(getUsageSummary(), null, 2));

  const copyscapeWorstCase = 0.03 + Math.ceil((2400 - 200) / 100) * 0.01; // = 0.25
  try {
    assertWithinBudget(copyscapeWorstCase);
    console.log("BUG: should have thrown BudgetExceededError");
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      console.log("Correctly blocked before any Copyscape request was sent:", e.message);
    } else {
      throw e;
    }
  }

  console.log("\n--- Same cap, logged with recordFlatUsage() (what Copyscape's REAL response cost would use) ---");
  delete process.env.BLG_MONTHLY_BUDGET_USD;
  const { recordFlatUsage } = require("./src/llm/usageTracker");
  const entry = recordFlatUsage({ provider: "copyscape", model: "copyscape-premium-csearch", task: "duplicate_content_check", costUsd: 0.25, note: "2400 words, 1 result" });
  console.log("Recorded:", JSON.stringify(entry, null, 2));
  console.log("Now appears in `blg usage` alongside LLM spend:", JSON.stringify(getUsageSummary(), null, 2));
}

main();
