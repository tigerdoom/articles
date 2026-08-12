/**
 * Retries an LLM generation attempt a small, fixed number of times, but
 * only when the failure looks transient/probabilistic (truncated output,
 * malformed JSON) rather than deterministic (bad/missing API key, budget
 * exceeded, network unreachable). Retrying a deterministic failure just
 * fails the same way again and burns an extra paid call doing it -- those
 * are rethrown immediately on the first attempt instead.
 *
 * Every attempt runs the FULL passed-in function, including its own
 * pre-call budget check and post-call usage recording -- a retry is a
 * genuine new API call with its own real cost, never a free replay.
 */
export async function withTransientRetry<T>(attempt: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await attempt();
    } catch (e) {
      lastError = e;
      const message = e instanceof Error ? e.message : String(e);
      const looksTransient = /cut off|failed to parse|no json object found/i.test(message);
      if (!looksTransient || i === maxAttempts) throw e;
      console.error(
        `[llm] Attempt ${i}/${maxAttempts} failed in a way that looks transient (${message.slice(0, 120)}${
          message.length > 120 ? "..." : ""
        }) -- retrying with a fresh call.`
      );
    }
  }
  // Unreachable (the loop above always either returns or throws), but
  // keeps TypeScript's control-flow analysis happy.
  throw lastError;
}
