import { GeoAuditReport, GeoAuditResult, OrgProfile } from "../types";

/**
 * Phase 4. Scaffold, as planned ("high marketing leverage, low
 * engineering cost" — build after the content engine, not before). This
 * checks whether an LLM's own answer mentions the brand for a panel of
 * category prompts.
 *
 * There is no live-querying implementation here: doing this properly means
 * calling out to each provider's API (Anthropic, OpenAI, Perplexity,
 * Google) with real spend attached, which shouldn't happen without an
 * explicit go-ahead. What's real: the prompt-panel structure and report
 * shape. Swap runMockGeoAudit for real provider calls per-provider when
 * you're ready to spend on it.
 */
export async function runGeoAudit(org: OrgProfile, prompts?: string[]): Promise<GeoAuditReport> {
  const panel = prompts && prompts.length > 0 ? prompts : defaultPromptPanel(org);
  const providers = ["chatgpt", "claude", "perplexity", "gemini"];

  const results: GeoAuditResult[] = [];
  for (const provider of providers) {
    for (const prompt of panel) {
      results.push(mockQuery(provider, prompt, org));
    }
  }

  const citationRate = results.filter((r) => r.brandMentioned).length / results.length;

  return { orgId: org.id, runAt: new Date().toISOString(), results, citationRate };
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
