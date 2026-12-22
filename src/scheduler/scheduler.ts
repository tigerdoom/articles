import * as path from "node:path";
import * as cron from "node-cron";

import { ScheduledJob } from "./types";
import { getScheduledJob, listScheduledJobs, recordScheduledJobRun } from "../store";
import { onboardOrg } from "../pipeline/onboarding";
import { generateBrief } from "../pipeline/briefGenerator";
import { generateArticle } from "../pipeline/articleGenerator";
import { buildSite } from "../site/buildSite";
import { ContentType } from "../types";
import { saveArticle, saveScheduledJob } from "../store";
import { publishGuideToCompliance, formatComplianceSyncResult } from "../sync/compliancePublisher";
import { pickNextKeyword } from "../pipeline/categoryKeywordPools";
import { GuideCategorySlug } from "../sync/guideCategoryClassifier";

const DEFAULT_SITE_OUT_DIR = path.join(__dirname, "..", "..", "site");

/**
 * Runs one job to completion by dispatching on its type -- the entire
 * point of this function is that it calls the SAME functions `blg run`
 * and `blg site build` call, not a re-parsed copy of the CLI. Adding a
 * job type means adding a case here, not a new argv-parsing scheme.
 * Every outcome (success or failure) is recorded on the job itself via
 * recordScheduledJobRun so `blg schedule list` shows real history, not
 * just what's currently registered.
 */
export async function runJob(job: ScheduledJob): Promise<void> {
  const startedAt = new Date().toISOString();
  try {
    switch (job.type) {
      case "run": {
        // Autonomous path: onboard → brief → generate → QA. If QA passes,
        // the article is approved AND synced to compliance.tricitylabs.com
        // automatically — the "everything generated goes through, humans
        // review on a 14-day cadence" model agreed with the product owner
        // (see docs/AUTONOMY_POLICY.md once that exists). Manual CLI
        // approval (`blg approve`) is still there for one-off articles
        // generated outside the scheduler.
        const org = await onboardOrg(job.url);
        const brief = generateBrief(org, job.keyword, {
          additionalKeywords: job.additionalKeywords,
          contentType: (job.contentType as ContentType) || "guide",
        });
        const article = await generateArticle(org, brief);

        // Gate on QA. A failed article is NOT approved and NOT synced —
        // it stays as a diagnostic row so the next human review can see
        // what failed and why.
        if (article.status !== "qa_passed") {
          recordScheduledJobRun(
            job.id,
            "error",
            `[${startedAt}] Generated article ${article.id} for ${org.name} failed QA (status: ${article.status}). Not approved, not synced.`
          );
          break;
        }

        // Approve in place, then fire the sync. Mirrors `blg approve`'s
        // logic exactly so there's one code path for "what approval
        // does", not two slightly-different ones.
        article.status = "approved";
        saveArticle(article);

        const syncResult = await publishGuideToCompliance(article, org);
        const syncLine = formatComplianceSyncResult(syncResult);

        // The job's outcome is "error" only when the sync genuinely
        // failed (network/HTTP error). A "skipped" sync (missing secret,
        // missing Gemini key) is reported as success on the generation +
        // approval, with the sync-skipped reason spelled out — the
        // operator usually just needs to set the missing env var.
        const outcome = syncResult.ok || syncResult.skipped ? "success" : "error";
        recordScheduledJobRun(
          job.id,
          outcome,
          `[${startedAt}] Generated ${article.id} for ${org.name} → approved → ${syncLine}`
        );
        break;
      }
      case "site-build": {
        const result = await buildSite({ baseUrl: job.baseUrl, outDir: DEFAULT_SITE_OUT_DIR, orgId: job.orgId });
        recordScheduledJobRun(
          job.id,
          "success",
          `[${startedAt}] Built ${result.articleCount} article page(s), skipped ${result.skippedCount} not-yet-approved.`
        );
        break;
      }
      case "category-refresh": {
        // Autonomous category refresh. Picks the next unused keyword
        // from the category's pool, then runs the same flow as the
        // "run" case — onboard, brief, generate, QA, auto-approve on
        // pass, sync. On success, records the keyword as used on the
        // job itself so the NEXT fire picks a different one. On
        // failure, the keyword is NOT marked used — the next run
        // retries it rather than silently burning a pool slot.
        const used = job.usedKeywords ?? [];
        const keyword = pickNextKeyword(job.category as GuideCategorySlug, used);

        const org = await onboardOrg(job.url);
        const brief = generateBrief(org, keyword, { contentType: "guide" });
        const article = await generateArticle(org, brief);

        if (article.status !== "qa_passed") {
          recordScheduledJobRun(
            job.id,
            "error",
            `[${startedAt}] category=${job.category} keyword="${keyword}" → article ${article.id} failed QA (status: ${article.status}). Keyword NOT marked used — next run will retry it.`
          );
          break;
        }

        article.status = "approved";
        saveArticle(article);

        // Pass job.category as overrideCategory — the autonomous flow
        // KNOWS the target category because the article was generated
        // for this specific category's pool. Letting Gemini re-classify
        // from the article content can misroute generic keywords (e.g.
        // "property services" reads as compliance-consultancy to the
        // content classifier, archiving the wrong current guide).
        const syncResult = await publishGuideToCompliance(article, org, job.category as GuideCategorySlug);
        const syncLine = formatComplianceSyncResult(syncResult);

        // Only mark the keyword used when the whole pipeline (through
        // sync) actually completed. A skipped sync (missing env var)
        // still counts the article as "shipped locally" — the operator
        // can configure credentials and retry — so we burn the
        // keyword on skipped too. A HARD sync error does NOT burn it.
        if (syncResult.ok || syncResult.skipped) {
          job.usedKeywords = [...used, keyword];
          saveScheduledJob(job);
        }

        const outcome = syncResult.ok || syncResult.skipped ? "success" : "error";
        recordScheduledJobRun(
          job.id,
          outcome,
          `[${startedAt}] category=${job.category} keyword="${keyword}" → generated ${article.id} → approved → ${syncLine}`
        );
        break;
      }
      default: {
        // Exhaustiveness guard -- if a new ScheduledJobType is ever added
        // to types.ts without a case here, this throws loudly at runtime
        // instead of silently doing nothing.
        const _exhaustive: never = job;
        throw new Error(`Unhandled scheduled job type: ${JSON.stringify(_exhaustive)}`);
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    recordScheduledJobRun(job.id, "error", `[${startedAt}] ${message}`);
    // Logged, not rethrown -- one job failing must never crash the
    // scheduler process and take every other registered job down with it.
    console.error(`[scheduler] Job ${job.id} (${job.type}) failed: ${message}`);
  }
}

/**
 * Runs a single job immediately, outside its cron schedule -- for manual
 * testing ("does this job actually work") without waiting for its next
 * scheduled fire time. Used by `blg scheduler run-now <jobId>`.
 */
export async function runJobNow(jobId: string): Promise<void> {
  const job = getScheduledJob(jobId);
  if (!job) throw new Error(`Unknown scheduled job: ${jobId}`);
  await runJob(job);
}

/**
 * Long-running process: registers every ENABLED job with node-cron and
 * keeps the process alive so each fires on its own schedule. This is an
 * in-process scheduler, not an OS-level one -- it only fires jobs while
 * this process (`blg scheduler start`) is actually running. On Windows,
 * keep it alive via a dedicated terminal window, a process manager
 * (pm2/NSSM), or a Task Scheduler entry configured to restart it -- see
 * README "Scheduling" section.
 */
export function startScheduler(): void {
  const jobs = listScheduledJobs().filter((j) => j.enabled);
  if (jobs.length === 0) {
    console.log("No enabled scheduled jobs found. Add one with `blg schedule add-run` or `blg schedule add-site-build`.");
    return;
  }

  for (const job of jobs) {
    if (!cron.validate(job.cronExpression)) {
      console.error(`[scheduler] Skipping job ${job.id}: invalid cron expression "${job.cronExpression}".`);
      continue;
    }
    const task = cron.schedule(job.cronExpression, () => {
      console.log(`[scheduler] Firing job ${job.id} (${job.type}) at ${new Date().toISOString()}...`);
      void runJob(job);
    });
    task.on("execution:failed", (ctx) => {
      console.error(`[scheduler] Job ${job.id} execution error:`, ctx.execution?.error);
    });
    console.log(`[scheduler] Registered job ${job.id} (${job.type}): "${job.cronExpression}" -- ${job.description}`);
  }

  console.log(`[scheduler] ${jobs.length} job(s) registered. Running -- Ctrl+C to stop.`);
}
