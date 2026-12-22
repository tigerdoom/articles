/**
 * A scheduled job is deliberately NOT "run this arbitrary CLI string" --
 * that would mean re-parsing shell-quoted args and shelling out to a new
 * process, which is both fragile and inconsistent with how every other
 * entrypoint in this codebase (CLI, `blg ui`) works: calling the same
 * pipeline functions directly. Instead, a job has a fixed `type`, and
 * scheduler.ts's runJob() dispatches each type to the exact same
 * function the CLI command of the same name calls (onboardOrg ->
 * generateBrief -> generateArticle for "run"; buildSite for
 * "site-build"). Adding a new job type means adding one case to that
 * switch, not inventing a new argv-parsing scheme.
 */
export type ScheduledJobType = "run" | "site-build" | "category-refresh";

export interface ScheduledJobBase {
  id: string;
  type: ScheduledJobType;
  /** Standard 5-field cron expression (node-cron syntax), e.g. "0 8 * * 1" = every Monday at 08:00. */
  cronExpression: string;
  description: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt?: string;
  lastRunStatus?: "success" | "error";
  lastRunMessage?: string;
}

/** Mirrors `blg run <url> --keyword ...`: onboard -> brief -> generate -> QA, end to end. */
export interface RunScheduledJob extends ScheduledJobBase {
  type: "run";
  url: string;
  keyword: string;
  additionalKeywords?: string[];
  contentType?: string;
}

/** Mirrors `blg site build --base-url ...`: render all approved articles to site/. */
export interface SiteBuildScheduledJob extends ScheduledJobBase {
  type: "site-build";
  baseUrl: string;
  orgId?: string;
}

/**
 * Autonomous category refresh: picks the next keyword from
 * categoryKeywordPools.ts's curated list for `category` and runs the
 * same end-to-end pipeline as `RunScheduledJob` — onboard → brief ->
 * generate -> QA -> auto-approve -> sync. One scheduled job per
 * category gives the whole Compliance Journal an autonomous content
 * engine: 15 jobs on staggered cadences, LRU rotation through 50+
 * keyword angles per category.
 *
 * `usedKeywords` is appended on every successful run and never on a
 * failure, so a QA failure or sync error doesn't burn the keyword —
 * the next run tries it again. When every keyword has been used
 * (pool exhausted after ~50 successful runs), the selector recycles
 * from the top with a warning; the operator refreshes the pool on
 * their own cadence.
 */
export interface CategoryRefreshScheduledJob extends ScheduledJobBase {
  type: "category-refresh";
  /** One of the 15 directory category slugs. */
  category: string;
  /** URL to onboard against (same role as RunScheduledJob.url). */
  url: string;
  /** Keywords from the pool already consumed by this job. Appended on each successful run; empty on a new job. */
  usedKeywords?: string[];
}

export type ScheduledJob = RunScheduledJob | SiteBuildScheduledJob | CategoryRefreshScheduledJob;
