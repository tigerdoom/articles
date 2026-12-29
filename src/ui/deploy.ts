import * as fs from "node:fs";
import * as path from "node:path";
import { spawn } from "node:child_process";

/**
 * Deploy is deliberately conservative. We don't know how the existing
 * articles.tricitylabs.com Vercel project was created (CLI, dashboard
 * upload, or a git-connected repo somewhere else) — guessing wrong could
 * create a duplicate/stray Vercel project or deploy to the wrong place.
 * So: only ever redeploy via the Vercel CLI, and only if this exact site
 * folder is already linked (a `.vercel/project.json` exists, created by
 * running `vercel link` once, interactively, by a human who can pick the
 * right existing project). No link -> refuse with instructions, never
 * silently create a new project.
 */
export function isVercelLinked(siteDir: string): boolean {
  return fs.existsSync(path.join(siteDir, ".vercel", "project.json"));
}

export interface DeployResult {
  ok: boolean;
  message: string;
  output?: string;
}

/**
 * Deploying via `vercel --prod` from a spawned child process (not your
 * actual interactive terminal) frequently can't see an ambient CLI login
 * session, even on the machine where you ran `vercel login`/`vercel
 * link` yourself — this bit us in testing. Vercel's own recommended fix
 * for exactly this case is a personal access token passed explicitly:
 * https://vercel.com/docs/cli#deploying-a-project -> generate one at
 * vercel.com -> Account Settings -> Tokens, then set it as VERCEL_TOKEN
 * in the environment `blg ui` runs in (never paste it into chat, never
 * commit it to a file in this repo).
 *
 * Second Windows gotcha (added 2026-12): `npx`-wrapped processes on
 * Windows sometimes return non-zero exit codes even when the underlying
 * tool reported success. The symptom is a successful deploy ("✓ Ready in
 * 8s" + production URL present in the captured output) that the UI
 * nonetheless reports as "vercel exited with code 1". So we treat
 * vercel's own in-output success signal as authoritative alongside the
 * exit code — if either says success, we trust that.
 */
export function deployToVercel(siteDir: string): Promise<DeployResult> {
  return new Promise((resolve) => {
    if (!isVercelLinked(siteDir)) {
      resolve({
        ok: false,
        message:
          `${siteDir} isn't linked to a Vercel project yet. Run "npx vercel link" from inside that folder once ` +
          `(it will ask you to select the existing articles.tricitylabs.com project) — after that, Deploy will work from here.`,
      });
      return;
    }

    const token = process.env.VERCEL_TOKEN;
    const args = ["vercel", "--prod", "--yes"];
    if (token) args.push("--token", token);

    const proc = spawn("npx", args, { cwd: siteDir, shell: true });
    let output = "";
    proc.stdout.on("data", (d) => (output += d.toString()));
    proc.stderr.on("data", (d) => (output += d.toString()));
    proc.on("close", (code) => {
      const authFailure = !token && /no existing credentials|please run `?vercel login`?/i.test(output);
      // Windows npx-wrapper gotcha: trust vercel's own success signal in the
      // captured output, not just the process exit code. "✓ Ready in <time>"
      // is only printed on a successful production deploy.
      const succeededByOutput = /✓\s*Ready\b/i.test(output);
      const ok = code === 0 || succeededByOutput;
      resolve({
        ok,
        message:
          ok
            ? "Deployed to Vercel."
            : authFailure
              ? `vercel couldn't find a login session from this process. Set VERCEL_TOKEN in the environment "blg ui" runs in — generate one at vercel.com → Account Settings → Tokens — and try again.`
              : `vercel exited with code ${code}.`,
        output,
      });
    });
    proc.on("error", (err) => {
      resolve({ ok: false, message: `Failed to run vercel CLI: ${err.message}` });
    });
  });
}
