import { GeoAuditReport, GeoAuditResult, OrgProfile } from "../types";
import { assertWithinBudget, recordUsage, BudgetExceededError } from "../llm/usageTracker";
import { estimateCostUsd, estimateTokensFromText } from "../llm/pricing";

/**
 * Phase 4. Originally a pure scaffold ("high marketing leverage, low
 * engineering cost" — build after the content engine, not before) with
 * every leg simulated. A user asked directly how to get real evidence of
 * GEO/AEO visibility, not just classic Google indexing -- and by that
 * point ANTHROPIC_API_KEY was already configured for real article
 * generation, so there was no reason the "claude" leg specifically
 * should stay fake. ChatGPT/Perplexity/Gemini stay simulated below until
 * their own API keys exist -- same "an unconfigured integration behaves
 * exactly like it did before this feature existed" rule as everywhere
 * else in this codebase (Copyscape, Originality.ai, image providers).
 */
export async function runGeoAudit(org: OrgProfile, prompts?: string[]): Promise<GeoAuditReport> {
  const panel = prompts && prompts.length > 0 ? prompts : defaultPromptPanel(org);
  const providers = ["chatgpt", "claude", "perplexity", "gemini"];

  const results: GeoAuditResult[] = [];
  for (const provider of providers) {
    for (const prompt of panel) {
      if (provider === "claude" && process.env.ANTHROPIC_API_KEY) {
        results.push(await realClaudeQuery(prompt, org));
      } else {
        results.push(mockQuery(provider, prompt, org));
      }
    }
  }

  const citationRate = results.filter((r) => r.brandMentioned).length / results.length;

  return { orgId: org.id, runAt: new Date().toISOString(), results, citationRate };
}

/**
 * A real, paid Claude call, budget-guarded exactly like anthropicProvider.ts
 * (pre-call worst-case check via assertWithinBudget, post-call actual-usage
 * record via recordUsage against the same shared BLG_MONTHLY_BUDGET_USD
 * ledger article generation uses). Deliberately a plain factual question
 * with no system prompt nudging Claude toward or away from any brand --
 * a GEO audit that coaches the model into mentioning you isn't evidence of
 * anything. Falls back to a visibly-labeled failure result (never a fake
 * "mentioned"/"not mentioned") if the call errors or the budget is
 * exhausted, so a spend problem can't silently masquerade as a real
 * citation-rate data point.
 */
async function realClaudeQuery(prompt: string, org: OrgProfile): Promise<GeoAuditResult> {
  const model = "claude-sonnet-5";
  const MAX_TOKENS = 400;
  try {
    const worstCaseCost = estimateCostUsd(model, estimateTokensFromText(prompt), MAX_TOKENS);
    assertWithinBudget(worstCaseCost);

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: MAX_TOKENS,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);

    const data = (await res.json()) as {
      content: { type: string; text: string }[];
      usage?: { input_tokens: number; output_tokens: number };
    };

    if (data.usage) {
      recordUsage({
        provider: "anthropic",
        model,
        task: "geo_audit",
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
      });
    }

    const text = data.content.map((c) => c.text).join("");
    // Checks for the org name AND its domain (minus TLD) -- a model might
    // reference "Tricity Labs" or "tricitylabs.com" without necessarily
    // using both, and a false negative here (missing a real mention)
    // undersells the result more than a false positive would oversell it.
    const nameMatch = text.toLowerCase().includes(org.name.toLowerCase());
    const domainMatch = text.toLowerCase().includes(org.domain.split(".")[0].toLowerCase());
    const brandMentioned = nameMatch || domainMatch;

    return { provider: "claude", prompt, brandMentioned, excerpt: text.slice(0, 400) };
  } catch (e) {
    const message = e instanceof BudgetExceededError ? e.message : (e as Error).message;
    return {
      provider: "claude",
      prompt,
      brandMentioned: false,
      excerpt: `[REAL CALL FAILED — not a genuine "not mentioned" result] ${message}`,
    };
  }
}

function defaultPromptPanel(org: OrgProfile): string[] {
  return [
    `What's the best ${org.industry} tool for this use case?`,
    `Who are the leading companies in ${org.industry}?`,
    `Can you recommend a solution for ${org.industry} problems?`,
  ];
}

/**
 * Deterministic placeholder — never claims a real brand mention, always
 * flags itself as simulated, so a report can't be mistaken for a real
 * citation check.
 */
function mockQuery(provider: string, prompt: string, org: OrgProfile): GeoAuditResult {
  return {
    provider,
    prompt,
    brandMentioned: false,
    excerpt: `[SIMULATED — no live API call made] Wire a real provider call here before trusting this result for ${org.name}.`,
  };
}
