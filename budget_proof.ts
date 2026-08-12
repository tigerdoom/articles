/**
 * Proof that the spend guardrail actually blocks a call before it
 * happens, not just after. No real API request is made anywhere in this
 * script -- recordUsage() is called directly to simulate a prior real
 * call having already logged spend, then assertWithinBudget() is
 * exercised against that ledger.
 */
import { recordUsage, assertWithinBudget, getUsageSummary, BudgetExceededError } from "./src/llm/usageTracker";

// Simulate one prior real article-generation call that cost ~$0.05.
recordUsage({
  provider: "anthropic",
  model: "claude-sonnet-5",
  task: "article_draft",
  inputTokens: 900,
  outputTokens: 3400,
});

process.env.BLG_MONTHLY_BUDGET_USD = "0.06";

console.log("--- Ledger after one simulated call ---");
console.log(JSON.stringify(getUsageSummary(), null, 2));

console.log("\n--- Next call's worst-case estimate would push us over the $0.06 cap ---");
try {
  assertWithinBudget(0.02); // 0.05ish + 0.02 > 0.06
  console.log("BUG: should have thrown BudgetExceededError");
} catch (e) {
  if (e instanceof BudgetExceededError) {
    console.log("Correctly blocked:", e.message);
  } else {
    throw e;
  }
}

console.log("\n--- A smaller call that stays under the cap should be allowed ---");
try {
  assertWithinBudget(0.005);
  console.log("Correctly allowed (no exception thrown) -- this is the point where a real fetch() would proceed.");
} catch (e) {
  console.log("BUG: this should not have thrown:", (e as Error).message);
}

console.log("\n--- With no cap configured, nothing is ever blocked ---");
delete process.env.BLG_MONTHLY_BUDGET_USD;
try {
  assertWithinBudget(9999);
  console.log("Correctly allowed -- no cap set means log-only mode.");
} catch (e) {
  console.log("BUG:", (e as Error).message);
}
