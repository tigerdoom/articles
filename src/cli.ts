#!/usr/bin/env node
import { loadEnvFile } from "./envFile";
loadEnvFile();
import "./proxySupport";
import { Command } from "commander";
import * as fs from "node:fs";
import * as path from "node:path";

import { onboardOrg, onboardOrgManual, ManualOrgInput } from "./pipeline/onboarding";
import { generateBrief } from "./pipeline/briefGenerator";
import { generateArticle } from "./pipeline/articleGenerator";
import { runTechnicalAudit } from "./audit/technicalAudit";
import { runGeoAudit } from "./geo/geoMonitor";
import { buildLinkedInCarouselPdf } from "./ui/linkedinCarousel";
import { checkIndexingStatus } from "./searchconsole/indexingStatus";
import { getSearchPerformance } from "./searchconsole/searchPerformance";
import { slugify } from "./textSlug";
import { publishArticle } from "./connectors/publisher";
import {
  publishGuideToCompliance,
  prepareCompliancePayload,
  formatComplianceSyncResult,
} from "./sync/compliancePublisher";
import { getUsageSummary } from "./llm/usageTracker";
import { buildSite } from "./site/buildSite";
import { servePreview } from "./site/previewServer";
import { createServer } from "./ui/server";
import { isVercelLinked } from "./ui/deploy";
import { getConfiguredProvider } from "./llm/adapter";
import { getConfiguredDuplicateContentProvider, getConfiguredAiProbabilityProvider } from "./qa/originalityAdapter";
import { getConfiguredImageProvider } from "./images/imageAdapter";
import {
  matchCandidates,
  reviewCandidate,
  listPendingReview,
  getInsertableBacklinks,
} from "./backlinks/backlinkExchange";
import {
  getOrg,
  getBrief,
  getArticle,
  listOrgs,
  listArticlesByOrg,
  saveArticle,
  getNarrativeDoc,
  listNarrativeDocs,
  deleteOrg,
  deleteArticle,
  listBackups,
  setOrgAuthors,
  saveScheduledJob,
  getScheduledJob,
  listScheduledJobs,
  deleteScheduledJob,
  newId,
} from "./store";
import { AuthorProfile, ContentType, ReferenceSource } from "./types";
import { ScheduledJob } from "./scheduler/types";
import * as cron from "node-cron";
import { runJobNow, startScheduler } from "./scheduler/scheduler";

/** Shared by `blg brief` and `blg run` -- reads a JSON array of {title, content, sourceUrl?} for repurposing existing content (e.g. a LinkedIn article) you already wrote. */
function maybeReadReferenceFile(referenceFile?: string): ReferenceSource[] | undefined {
  if (!referenceFile) return undefined;
  const raw = fs.readFileSync(referenceFile, "utf-8");
  const parsed = JSON.parse(raw) as ReferenceSource[];
  console.error(`Loaded ${parsed.length} reference source(s) from ${referenceFile}.`); // stderr -- see note above
  return parsed;
}

import {
  generateBoardReport,
  generateFundingSubmission,
  generateRiskPrognosis,
  generateTenantComms,
  generateVerifiedCaseStudy,
  approveNarrativeDoc,
} from "./verity/narrativeGenerator";

const OUTPUT_DIR = path.join(__dirname, "..", "output-articles");

const program = new Command();
program.name("blg").description("In-house programmatic SEO / GEO content engine (BLG-clone, Phase 1 focus)");

program
  .command("onboard <url>")
  .description("Phase 1: crawl a site and build its brand/industry profile")
  .action(async (url: string) => {
    const org = await onboardOrg(url);
    console.log(JSON.stringify(org, null, 2));
  });

program
  .command("onboard-manual <jsonFile>")
  .description("Register an org from a JSON file instead of crawling -- for sites the crawler can't reach (bot-blocking, auth walls, network restrictions). See examples/manual-org-example.json")
  .action((jsonFile: string) => {
    const raw = fs.readFileSync(jsonFile, "utf-8");
    const input = JSON.parse(raw) as ManualOrgInput;
    const org = onboardOrgManual(input);
    console.log(JSON.stringify(org, null, 2));
  });

program
  .command("brief")
  .requiredOption("--org <orgId>", "org id from `blg onboard`")
  .requiredOption("--keyword <keyword>", "target keyword for this article")
  .option("--additional-keywords <csv>", "comma-separated extra keywords found ranking on a competitor page")
  .option("--content-type <type>", "guide | comparison | listicle | faq | how_to | other", "guide")
  .option("--reference-file <jsonFile>", "JSON array of {title, content, sourceUrl?} -- existing content you already wrote (e.g. a LinkedIn article) to expand into a fuller site piece")
  .description("Phase 1: turn a target keyword into a content brief -- optionally seeded with your own existing content")
  .action(async (opts: {
    org: string;
    keyword: string;
    additionalKeywords?: string;
    contentType?: string;
    referenceFile?: string;
  }) => {
    const org = requireOrg(opts.org);
    const referenceSources = maybeReadReferenceFile(opts.referenceFile);
    const brief = generateBrief(org, opts.keyword, {
      additionalKeywords: opts.additionalKeywords
        ? opts.additionalKeywords.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      contentType: (opts.contentType as ContentType) || "guide",
      referenceSources,
    });
    console.log(JSON.stringify(brief, null, 2));
  });

program
  .command("generate")
  .requiredOption("--brief <briefId>", "brief id from `blg brief`")
  .description("Phase 1: generate a structured article draft and run the QA gate")
  .action(async (opts: { brief: string }) => {
    const brief = getBrief(opts.brief);
    if (!brief) throw new Error(`Unknown brief: ${opts.brief}`);
    const org = requireOrg(brief.orgId);
    const article = await generateArticle(org, brief);
    printQaSummary(article.id);
    writeArticleFile(article.id);
  });

program
  .command("run <url>")
  .requiredOption("--keyword <keyword>", "target keyword")
  .option("--additional-keywords <csv>", "comma-separated extra keywords found ranking on a competitor page")
  .option("--content-type <type>", "guide | comparison | listicle | faq | how_to | other", "guide")
  .option("--reference-file <jsonFile>", "JSON array of {title, content, sourceUrl?} -- existing content you already wrote (e.g. a LinkedIn article) to expand into a fuller site piece")
  .description("Full Phase 1 pipeline in one shot: onboard -> brief -> generate -> QA")
  .action(async (url: string, opts: {
    keyword: string;
    additionalKeywords?: string;
    contentType?: string;
    referenceFile?: string;
  }) => {
    const org = await onboardOrg(url);
    console.log(`Onboarded ${org.name} (${org.domain}), industry guess: ${org.industry}`);
    const referenceSources = maybeReadReferenceFile(opts.referenceFile);
    const brief = generateBrief(org, opts.keyword, {
      additionalKeywords: opts.additionalKeywords
        ? opts.additionalKeywords.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      contentType: (opts.contentType as ContentType) || "guide",
      referenceSources,
    });
    console.log(`Brief created: ${brief.id}`);
    const article = await generateArticle(org, brief);
    printQaSummary(article.id);
    writeArticleFile(article.id);
  });

program
  .command("qa <articleId>")
  .description("Print the QA report for an already-generated article")
  .action((articleId: string) => printQaSummary(articleId));

program
  .command("approve <articleId>")
  .description("Human sign-off: only qa_passed articles can be approved for publishing")
  .action(async (articleId: string) => {
    const article = getArticle(articleId);
    if (!article) throw new Error(`Unknown article: ${articleId}`);
    if (article.status !== "qa_passed") {
      console.log(`Refusing to approve: status is "${article.status}", not "qa_passed".`);
      return;
    }
    article.status = "approved";
    saveArticle(article);
    console.log(`Article ${articleId} approved. It can now be published.`);
    // Fire the Directory sync as a side-effect of approve. Never blocks or
    // reverses the approval: a failure here leaves the article approved
    // locally and the admin can retry with `blg sync-guide <id>`.
    const org = requireOrg(article.orgId);
    const result = await publishGuideToCompliance(article, org);
    console.log(formatComplianceSyncResult(result));
  });

program
  .command("sync-guide <articleId>")
  .option("--dry-run", "print the signed payload that would be sent, don't hit the network")
  .description("Re-send an approved article to compliance.tricitylabs.com/api/v1/guides/sync (idempotent: upsert on external_id)")
  .action(async (articleId: string, opts: { dryRun?: boolean }) => {
    const article = getArticle(articleId);
    if (!article) throw new Error(`Unknown article: ${articleId}`);
    if (article.status !== "approved") {
      console.log(`Refusing to sync: status is "${article.status}", not "approved". Run \`blg approve ${articleId}\` first.`);
      return;
    }
    const org = requireOrg(article.orgId);
    if (opts.dryRun) {
      // Dry-run still makes real Gemini calls (classification + summary),
      // and the configured image provider if any, so the output shows
      // exactly what would be POSTed. Both cost pennies per article;
      // worth it for the preview.
      try {
        const payload = await prepareCompliancePayload(article, org);
        console.log(JSON.stringify(payload, null, 2));
      } catch (err) {
        console.error(`Dry-run failed to prepare payload: ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 1;
      }
      return;
    }
    const result = await publishGuideToCompliance(article, org);
    console.log(formatComplianceSyncResult(result));
    if (!result.ok && !result.skipped) process.exitCode = 1;
  });

program
  .command("publish <articleId>")
  .option("--wp-url <url>")
  .option("--wp-user <user>")
  .option("--wp-app-password <password>")
  .option("--endpoint-url <url>")
  .option("--api-key <key>")
  .description("Phase 2: publish an approved article via the org's connector")
  .action(async (articleId: string, opts: Record<string, string | undefined>) => {
    const article = getArticle(articleId);
    if (!article) throw new Error(`Unknown article: ${articleId}`);
    const org = requireOrg(article.orgId);
    const result = await publishArticle(article, org, {
      wpUrl: opts.wpUrl,
      wpUser: opts.wpUser,
      wpAppPassword: opts.wpAppPassword,
      endpointUrl: opts.endpointUrl,
      apiKey: opts.apiKey,
    });
    console.log(JSON.stringify(result, null, 2));
  });

program
  .command("carousel <articleId>")
  .requiredOption("--out <file>", "path to write the PDF to, e.g. carousel.pdf")
  .description(
    "Repurposes an article's threeThings/keyTakeaways into a LinkedIn document-post carousel PDF -- see " +
      "src/ui/linkedinCarousel.ts. No LinkedIn posting happens here; upload the resulting file yourself " +
      "via LinkedIn's own 'Create a post' -> document option."
  )
  .action(async (articleId: string, opts: { out: string }) => {
    const article = getArticle(articleId);
    if (!article) throw new Error(`Unknown article: ${articleId}`);
    const org = requireOrg(article.orgId);
    const { buffer, slideCount, canonicalUrl } = await buildLinkedInCarouselPdf(article, org);
    fs.writeFileSync(opts.out, buffer);
    console.log(`Wrote ${slideCount}-slide carousel to ${opts.out} (links to ${canonicalUrl}).`);
  });

program
  .command("audit <url>")
  .description("Phase 3: lightweight technical SEO audit of a live URL")
  .action(async (url: string) => {
    const report = await runTechnicalAudit(url);
    console.log(JSON.stringify(report, null, 2));
  });

program
  .command("geo")
  .requiredOption("--org <orgId>", "org id")
  .description(
    "Phase 4: GEO/AEO prompt-panel check. The 'claude' leg is a real, budget-guarded API call " +
      "if ANTHROPIC_API_KEY is set (real spend, a few cents per run); chatgpt/perplexity/gemini stay simulated " +
      "until their own API keys exist -- see each result's own excerpt for which is which."
  )
  .action(async (opts: { org: string }) => {
    const org = requireOrg(opts.org);
    const report = await runGeoAudit(org);
    console.log(JSON.stringify(report, null, 2));
    const realCount = report.results.filter((r) => r.provider === "claude" && !r.excerpt.startsWith("[")).length;
    console.log(`\n${realCount} real Claude call(s) made. chatgpt/perplexity/gemini results above remain simulated (marked [SIMULATED]).`);
  });

const searchconsole = program
  .command("searchconsole")
  .description("Real Google Search Console data -- requires a service account set up per README's \"Search Console setup\" section");

searchconsole
  .command("status <url>")
  .description("Real-time indexing status for one URL, via Google's URL Inspection API (the same check Search Console's own UI runs)")
  .action(async (url: string) => {
    const result = await checkIndexingStatus(url);
    console.log(JSON.stringify(result, null, 2));
  });

searchconsole
  .command("check-all")
  .requiredOption("--base-url <url>", "e.g. https://articles.tricitylabs.com (no trailing slash) -- same value used for `blg site build`")
  .option("--org <orgId>", "limit to one org (default: every org's approved articles)")
  .description(
    "Real indexing status for every approved article's live URL, one URL Inspection call each, in sequence with a " +
      "short delay between calls (polite to the API's per-minute rate limit, not a documented requirement). Distinguishes " +
      "'never indexed' from 'indexed, just not matching real queries yet' -- the two look identical in Search Analytics " +
      "data alone (both show zero rows), but only the API's own coverageState field can actually tell them apart."
  )
  .action(async (opts: { baseUrl: string; org?: string }) => {
    const baseUrl = opts.baseUrl.replace(/\/$/, "");
    const orgs = opts.org ? [requireOrg(opts.org)] : listOrgs();
    const articles = orgs.flatMap((org) => listArticlesByOrg(org.id).filter((a) => a.status === "approved"));

    console.log(`Checking ${articles.length} approved article(s) against Google's live index...\n`);
    const results: { title: string; url: string; indexed: boolean; coverageState: string; error?: string }[] = [];

    for (const article of articles) {
      const slug = slugify(article.draft.title, 80) || article.id;
      const url = `${baseUrl}/articles/${slug}`;
      try {
        const status = await checkIndexingStatus(url);
        results.push({ title: article.draft.title, url, indexed: status.indexed, coverageState: status.coverageState });
      } catch (e) {
        results.push({ title: article.draft.title, url, indexed: false, coverageState: "ERROR", error: (e as Error).message });
      }
      // A short, deliberate pause between calls -- the URL Inspection API's
      // real per-minute quota is low enough that a tight loop over 30+
      // articles risks tripping it, which would surface as a real API
      // error, not a fabricated result either way -- this just makes that
      // less likely for a routine full-site check.
      await new Promise((r) => setTimeout(r, 500));
    }

    const notIndexed = results.filter((r) => !r.indexed);
    console.log(JSON.stringify(results, null, 2));
    console.log(`\n${results.length - notIndexed.length} indexed, ${notIndexed.length} not indexed (or errored) -- see coverageState/error above for why.`);
  });

searchconsole
  .command("performance")
  .option("--days <n>", "how many trailing days of Search Analytics data to pull", "28")
  .description("Real clicks/impressions/position per page from Google Search Analytics -- the strongest evidence a page is genuinely being found in search")
  .action(async (opts: { days: string }) => {
    const rows = await getSearchPerformance(Number(opts.days));
    console.log(JSON.stringify(rows, null, 2));
    console.log(`\n${rows.length} page(s) with search activity in the last ${opts.days} day(s).`);
  });

const backlink = program.command("backlink").description("Phase 5: backlink exchange with mandatory editorial review");

backlink
  .command("match <orgId>")
  .description("Suggest same-industry backlink candidates. Always lands in pending_review.")
  .action((orgId: string) => {
    const candidates = matchCandidates(orgId);
    console.log(JSON.stringify(candidates, null, 2));
    console.log(`\n${candidates.length} candidate(s) created, all pending_review. Nothing has been inserted into any article.`);
  });

backlink
  .command("pending")
  .description("List all backlink candidates awaiting human review")
  .action(() => {
    console.log(JSON.stringify(listPendingReview(), null, 2));
  });

backlink
  .command("review <candidateId>")
  .requiredOption("--decision <decision>", "approve or reject")
  .requiredOption("--notes <notes>", "reviewer notes (required — no silent approvals)")
  .description("The only way a backlink candidate can change status")
  .action((candidateId: string, opts: { decision: "approve" | "reject"; notes: string }) => {
    const updated = reviewCandidate(candidateId, opts.decision, opts.notes);
    console.log(JSON.stringify(updated, null, 2));
  });

backlink
  .command("insertable <articleId>")
  .description("List backlinks eligible for insertion into an article (approved only)")
  .action((articleId: string) => {
    console.log(JSON.stringify(getInsertableBacklinks(articleId), null, 2));
  });

const site = program.command("site").description("Build and preview a deployable static site from approved articles");

site
  .command("build")
  .requiredOption("--base-url <url>", "e.g. https://articles.tricitylabs.com (no trailing slash)")
  .option("--out <dir>", "output directory", "site")
  .option("--org <orgId>", "limit to one org; defaults to all orgs")
  .description("Render all approved articles to a static site/ directory")
  .action(async (opts: { baseUrl: string; out: string; org?: string }) => {
    const outDir = path.isAbsolute(opts.out) ? opts.out : path.join(__dirname, "..", opts.out);
    const result = await buildSite({ baseUrl: opts.baseUrl, outDir, orgId: opts.org });
    console.log(`Built ${result.articleCount} article page(s) to ${result.outDir}`);
    if (result.skippedCount > 0) {
      console.log(`Skipped ${result.skippedCount} article(s) not yet "approved" -- run "blg approve <id>" first.`);
    }
  });

site
  .command("preview")
  .option("--dir <dir>", "directory to serve", "site")
  .option("--port <port>", "port", "8787")
  .description("Serve the built site/ directory locally (for eyeballing, and for `blg audit` to check before deploying)")
  .action((opts: { dir: string; port: string }) => {
    const dir = path.isAbsolute(opts.dir) ? opts.dir : path.join(__dirname, "..", opts.dir);
    if (!fs.existsSync(dir)) {
      console.log(`${dir} doesn't exist yet -- run "blg site build" first.`);
      return;
    }
    const port = Number(opts.port);
    servePreview(dir, port);
    console.log(`Serving ${dir} at http://localhost:${port} -- Ctrl+C to stop.`);
  });

program
  .command("ui")
  .option("--port <port>", "port", "4000")
  .description("Start the local publishing dashboard (generate, review, approve, build/deploy site)")
  .action((opts: { port: string }) => {
    const app = createServer();
    const port = Number(opts.port);
    app.listen(port, () => {
      console.log(`Publishing dashboard running at http://localhost:${port} -- Ctrl+C to stop.`);
    });
  });

program
  .command("usage")
  .option("--month <yyyy-mm>", "defaults to current month")
  .description("Show LLM spend logged so far this month, and the configured budget cap (if any)")
  .action((opts: { month?: string }) => {
    const summary = opts.month ? getUsageSummary(opts.month) : getUsageSummary();
    console.log(`Month: ${summary.month}`);
    console.log(`Cap (BLG_MONTHLY_BUDGET_USD): ${summary.capUsd !== null ? `$${summary.capUsd.toFixed(2)}` : "not set — logging only, nothing is being blocked"}`);
    console.log(`Spent: $${summary.spentUsd.toFixed(4)}`);
    if (summary.remainingUsd !== null) console.log(`Remaining: $${summary.remainingUsd.toFixed(4)}`);
    console.log(`Calls: ${summary.callCount}`);
    for (const [provider, stats] of Object.entries(summary.byProvider)) {
      console.log(`  ${provider}: ${stats.calls} call(s), $${stats.costUsd.toFixed(4)}`);
    }
  });

/**
 * Reads back what got detected, not what's in the file -- deliberately
 * calls the exact same getConfigured*() functions every real code path
 * uses, rather than re-implementing the precedence rules (explicit env
 * var > auto-detect from whichever key is set > fall back to mock/noop)
 * a second time here. That's the actual point of this command: confirm
 * what the running process picked up (from `.env.local`, `.env`, or the
 * real shell environment) rather than just echoing file contents back,
 * which could be stale or shadowed by a real env var of the same name.
 * Never prints a raw key value -- only which provider won and whether a
 * given credential is present.
 */
program
  .command("config")
  .description("Show which optional integrations (LLM, images, plagiarism check, Vercel) are actually detected")
  .action(() => {
    const llm = getConfiguredProvider();
    console.log(`LLM provider:              ${llm.name}${llm.name === "mock" ? " (no ANTHROPIC_API_KEY/OPENAI_API_KEY set -- free, but not real content)" : ""}`);

    const image = getConfiguredImageProvider();
    console.log(`Image provider:             ${image.name}${image.name === "none" ? " (no PEXELS_API_KEY/PIXABAY_API_KEY set -- articles generate with zero images)" : ""}`);

    const dup = getConfiguredDuplicateContentProvider();
    console.log(`Duplicate-content check:    ${dup.name}${dup.name === "none" ? " (no COPYSCAPE_USERNAME/COPYSCAPE_API_KEY set)" : ""}`);

    const ai = getConfiguredAiProbabilityProvider();
    console.log(`AI-probability check:       ${ai.name}${ai.name === "none" ? " (no ORIGINALITY_API_KEY set)" : ""}`);

    const siteDir = path.join(__dirname, "..", "site");
    const linked = fs.existsSync(siteDir) && isVercelLinked(siteDir);
    const hasToken = !!process.env.VERCEL_TOKEN;
    console.log(`Vercel: linked=${linked ? "yes" : "no"}, VERCEL_TOKEN set=${hasToken ? "yes" : "no"}${linked && hasToken ? " -- deploy should work" : ""}`);

    console.log(`\nBudget cap (BLG_MONTHLY_BUDGET_USD): ${process.env.BLG_MONTHLY_BUDGET_USD || "not set"}`);
  });

/**
 * Recurring jobs, backed by node-cron. Deliberately NOT "run this
 * arbitrary shell command on a schedule" -- each job has a fixed type
 * ("run" or "site-build") that scheduler.ts dispatches straight to the
 * same functions the CLI commands of the same name call. `blg schedule
 * add-*` only registers a job; nothing fires until `blg scheduler start`
 * is actually running (this is an in-process scheduler, not an OS one --
 * see README "Scheduling").
 */
const schedule = program.command("schedule").description("Manage recurring jobs (run alongside `blg scheduler start`)");

function requireValidCron(expr: string): string {
  if (!cron.validate(expr)) {
    throw new Error(`Invalid cron expression: "${expr}". Expected standard 5-field cron syntax, e.g. "0 8 * * 1" (every Monday 08:00).`);
  }
  return expr;
}

schedule
  .command("add-run")
  .requiredOption("--url <url>", "site to onboard on each run")
  .requiredOption("--keyword <keyword>", "target keyword")
  .requiredOption("--cron <expr>", "5-field cron expression, e.g. \"0 8 * * 1\" (every Monday 08:00)")
  .option("--additional-keywords <csv>", "comma-separated extra keywords")
  .option("--content-type <type>", "guide | comparison | listicle | faq | how_to | other", "guide")
  .option("--description <text>", "human-readable label shown in `blg schedule list`")
  .description("Schedule a recurring full pipeline run (onboard -> brief -> generate -> QA), same as `blg run`")
  .action((opts: { url: string; keyword: string; cron: string; additionalKeywords?: string; contentType?: string; description?: string }) => {
    const job: ScheduledJob = {
      id: newId("job"),
      type: "run",
      cronExpression: requireValidCron(opts.cron),
      description: opts.description || `Run ${opts.url} for "${opts.keyword}"`,
      enabled: true,
      createdAt: new Date().toISOString(),
      url: opts.url,
      keyword: opts.keyword,
      additionalKeywords: opts.additionalKeywords ? opts.additionalKeywords.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      contentType: opts.contentType || "guide",
    };
    saveScheduledJob(job);
    console.log(`Scheduled ${job.id}: "${job.cronExpression}" -- ${job.description}`);
  });

schedule
  .command("add-category")
  .requiredOption("--category <slug>", "one of the 15 directory category slugs, e.g. retrofit-and-pas-2035")
  .requiredOption("--url <url>", "site to onboard on each run")
  .requiredOption("--cron <expr>", "5-field cron expression, e.g. \"0 9 1 * *\" (monthly at 09:00 on the 1st)")
  .option("--description <text>", "human-readable label shown in `blg schedule list`")
  .description("Schedule a monthly/weekly autonomous category refresh — picks the next keyword from the category\'s curated pool and runs the full pipeline. Recommended: monthly per category while compliance.* builds domain authority.")
  .action((opts: { category: string; url: string; cron: string; description?: string }) => {
    // Validate against the 15 known category slugs so a typo doesn\'t
    // land a job that silently fails on every fire with "unknown pool".
    const validCategories = new Set([
      "gas-and-heating", "electrical", "fire-safety", "energy-and-epc",
      "damp-and-mould", "asbestos", "water-hygiene", "building-surveys",
      "property-maintenance", "lift-and-equipment-safety",
      "environmental-health-and-safety", "compliance-consultancy",
      "other-property-services", "retrofit-and-pas-2035",
      "renewable-energy-and-low-carbon",
    ]);
    if (!validCategories.has(opts.category)) {
      throw new Error(`Unknown category "${opts.category}". Must be one of: ${[...validCategories].join(", ")}`);
    }
    const job: ScheduledJob = {
      id: newId("job"),
      type: "category-refresh",
      cronExpression: requireValidCron(opts.cron),
      description: opts.description || `Category refresh: ${opts.category}`,
      enabled: true,
      createdAt: new Date().toISOString(),
      category: opts.category,
      url: opts.url,
      usedKeywords: [],
    };
    saveScheduledJob(job);
    console.log(`Scheduled ${job.id}: "${job.cronExpression}" -- ${job.description}`);
    console.log(`  First fire will pick the top Core keyword from the ${opts.category} pool.`);
  });

schedule
  .command("add-site-build")
  .requiredOption("--base-url <url>", "e.g. https://articles.tricitylabs.com")
  .requiredOption("--cron <expr>", "5-field cron expression, e.g. \"0 6 * * *\" (every day 06:00)")
  .option("--org <orgId>", "limit to one org; defaults to all orgs")
  .option("--description <text>", "human-readable label shown in `blg schedule list`")
  .description("Schedule a recurring static-site rebuild from approved articles, same as `blg site build`")
  .action((opts: { baseUrl: string; cron: string; org?: string; description?: string }) => {
    const job: ScheduledJob = {
      id: newId("job"),
      type: "site-build",
      cronExpression: requireValidCron(opts.cron),
      description: opts.description || `Rebuild site for ${opts.baseUrl}`,
      enabled: true,
      createdAt: new Date().toISOString(),
      baseUrl: opts.baseUrl,
      orgId: opts.org,
    };
    saveScheduledJob(job);
    console.log(`Scheduled ${job.id}: "${job.cronExpression}" -- ${job.description}`);
  });

schedule
  .command("list")
  .description("List all scheduled jobs and their last-run result")
  .action(() => {
    const jobs = listScheduledJobs();
    if (jobs.length === 0) {
      console.log("No scheduled jobs yet -- add one with `blg schedule add-run` or `blg schedule add-site-build`.");
      return;
    }
    for (const j of jobs) {
      console.log(`\n${j.id} [${j.enabled ? "enabled" : "disabled"}] (${j.type}) -- "${j.cronExpression}"`);
      console.log(`  ${j.description}`);
      if (j.lastRunAt) console.log(`  Last run: ${j.lastRunAt} -> ${j.lastRunStatus} -- ${j.lastRunMessage}`);
    }
  });

schedule
  .command("enable <jobId>")
  .description("Re-enable a disabled job")
  .action((jobId: string) => {
    const job = getScheduledJob(jobId);
    if (!job) throw new Error(`Unknown scheduled job: ${jobId}`);
    job.enabled = true;
    saveScheduledJob(job);
    console.log(`Enabled ${jobId}. It will run once \`blg scheduler start\` is (re)started.`);
  });

schedule
  .command("disable <jobId>")
  .description("Disable a job without deleting it")
  .action((jobId: string) => {
    const job = getScheduledJob(jobId);
    if (!job) throw new Error(`Unknown scheduled job: ${jobId}`);
    job.enabled = false;
    saveScheduledJob(job);
    console.log(`Disabled ${jobId}.`);
  });

schedule
  .command("remove <jobId>")
  .description("Permanently delete a scheduled job")
  .action((jobId: string) => {
    const ok = deleteScheduledJob(jobId);
    console.log(ok ? `Deleted ${jobId}.` : `No scheduled job found with id ${jobId}.`);
  });

const scheduler = program.command("scheduler").description("Run scheduled jobs (the process that actually fires them)");

scheduler
  .command("start")
  .description("Start the long-running scheduler: registers every enabled job with node-cron and keeps firing them until stopped")
  .action(() => {
    startScheduler();
  });

scheduler
  .command("run-now <jobId>")
  .description("Run one scheduled job immediately, outside its cron schedule -- for testing a job without waiting for its next fire time")
  .action(async (jobId: string) => {
    await runJobNow(jobId);
    const job = getScheduledJob(jobId);
    console.log(job?.lastRunStatus === "error" ? `Failed: ${job.lastRunMessage}` : `Done: ${job?.lastRunMessage}`);
  });

const verity = program.command("verity").description("Evidence-to-Narrative and Verified Case Studies (Verity add-ons)");

verity
  .command("board-report <portfolioId>")
  .requiredOption("--start <isoDate>")
  .requiredOption("--end <isoDate>")
  .description("Generate a board-level portfolio evidence report")
  .action((portfolioId: string, opts: { start: string; end: string }) => {
    const doc = generateBoardReport(portfolioId, opts.start, opts.end);
    printNarrativeSummary(doc.id);
    writeNarrativeFile(doc.id);
  });

verity
  .command("funding-submission <portfolioId>")
  .requiredOption("--start <isoDate>")
  .requiredOption("--end <isoDate>")
  .description("Generate a Warm Homes: SHF evidence submission draft")
  .action((portfolioId: string, opts: { start: string; end: string }) => {
    const doc = generateFundingSubmission(portfolioId, opts.start, opts.end);
    printNarrativeSummary(doc.id);
    writeNarrativeFile(doc.id);
  });

verity
  .command("tenant-comms <propertyId>")
  .requiredOption("--start <isoDate>")
  .requiredOption("--end <isoDate>")
  .requiredOption("--address-ref <ref>", "e.g. 'Property 3' -- never a full address in this prototype")
  .description("Generate a plain-language tenant communication")
  .action((propertyId: string, opts: { start: string; end: string; addressRef: string }) => {
    const doc = generateTenantComms(propertyId, opts.start, opts.end, opts.addressRef);
    printNarrativeSummary(doc.id);
    writeNarrativeFile(doc.id);
  });

verity
  .command("case-study <projectId>")
  .requiredOption("--address-ref <ref>")
  .description("Generate a Verified Case Study for a completed retrofit project")
  .action((projectId: string, opts: { addressRef: string }) => {
    const doc = generateVerifiedCaseStudy(projectId, opts.addressRef);
    printNarrativeSummary(doc.id);
    writeNarrativeFile(doc.id);
  });

verity
  .command("prognosis <propertyId>")
  .requiredOption("--address-ref <ref>", "e.g. 'Property 3' -- never a full address in this prototype")
  .requiredOption("--end <isoDate>", "last day of the most recent monthly window to include")
  .option("--months <n>", "how many trailing calendar months to look at", "6")
  .description(
    "Detect whether a property has been consistently failing across recent months and, if so, draft a qualitative 'likely scenario if unaddressed' via the configured LLM (Anthropic by default; see LLM_PROVIDER)"
  )
  .action(async (propertyId: string, opts: { addressRef: string; end: string; months: string }) => {
    const months = Number(opts.months);
    if (!Number.isInteger(months) || months < 1) {
      throw new Error(`--months must be a positive integer, got "${opts.months}".`);
    }
    const doc = await generateRiskPrognosis(propertyId, opts.addressRef, opts.end, months);
    printNarrativeSummary(doc.id);
    writeNarrativeFile(doc.id);
  });

verity
  .command("approve <docId>")
  .description("Human sign-off: only ready_for_review documents can be approved")
  .action((docId: string) => {
    try {
      const doc = approveNarrativeDoc(docId);
      console.log(`Approved: ${doc.id} (${doc.docType})`);
    } catch (e) {
      console.log((e as Error).message);
    }
  });

verity
  .command("list [docType]")
  .description("List generated narrative documents, optionally filtered by type")
  .action((docType?: string) => {
    console.log(JSON.stringify(listNarrativeDocs(docType as any), null, 2));
  });

verity
  .command("show <docId>")
  .description("Print a narrative document's full status/check detail")
  .action((docId: string) => printNarrativeSummary(docId, true));

program
  .command("orgs")
  .description("List all onboarded orgs")
  .action(() => console.log(JSON.stringify(listOrgs(), null, 2)));

program
  .command("articles <orgId>")
  .description("List all articles for an org")
  .action((orgId: string) => console.log(JSON.stringify(listArticlesByOrg(orgId), null, 2)));

program
  .command("delete-org <orgId>")
  .description("Delete an org and cascade-delete every article that belongs to it (e.g. removing demo/test orgs)")
  .action((orgId: string) => {
    const result = deleteOrg(orgId);
    if (!result.deletedOrg) {
      console.log(`No org found with id ${orgId} -- nothing deleted.`);
      return;
    }
    console.log(`Deleted org ${orgId} and ${result.deletedArticles} associated article(s).`);
  });

program
  .command("set-authors <orgId> <jsonFile>")
  .description(
    "Set an org's real author profiles (E-E-A-T byline/credentials) from a JSON file -- an array of {name, title, credentials?, bio, linkedinUrl?}. Replaces the whole list. New articles auto-credit the first entry; existing articles are unaffected until regenerated."
  )
  .action((orgId: string, jsonFile: string) => {
    const raw = fs.readFileSync(jsonFile, "utf-8");
    const parsed = JSON.parse(raw) as Omit<AuthorProfile, "id">[];
    const authors: AuthorProfile[] = parsed.map((a) => ({ id: `author_${slugifyId(a.name)}`, ...a }));
    const org = setOrgAuthors(orgId, authors);
    console.log(`Set ${authors.length} author(s) for ${org.name}:`);
    for (const a of authors) console.log(` - ${a.name} (${a.title})`);
  });

program
  .command("authors <orgId>")
  .description("List an org's configured authors")
  .action((orgId: string) => {
    const org = requireOrg(orgId);
    const authors = org.authors || [];
    if (authors.length === 0) {
      console.log(`No authors configured for ${org.name} yet. Set with: blg set-authors ${orgId} <jsonFile>`);
      return;
    }
    console.log(JSON.stringify(authors, null, 2));
  });

program
  .command("backups")
  .description("List automatic store.json backups (data/backups/), newest first -- taken before every write, capped at the most recent 20")
  .action(() => {
    const files = listBackups();
    if (files.length === 0) {
      console.log("No backups yet -- one is taken automatically before the next write to data/store.json.");
      return;
    }
    console.log(`${files.length} backup(s) in data/backups/ (newest first):`);
    for (const f of files) console.log(` - ${f}`);
  });

program
  .command("delete-article <articleId>")
  .description("Delete a single article (e.g. a stale draft that predates a content rule change)")
  .action((articleId: string) => {
    const ok = deleteArticle(articleId);
    console.log(ok ? `Deleted article ${articleId}.` : `No article found with id ${articleId} -- nothing deleted.`);
  });

function requireOrg(orgId: string) {
  const org = getOrg(orgId);
  if (!org) throw new Error(`Unknown org: ${orgId}. Run "blg onboard <url>" first.`);
  return org;
}

function slugifyId(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function printQaSummary(articleId: string) {
  const article = getArticle(articleId);
  if (!article) throw new Error(`Unknown article: ${articleId}`);
  const qa = article.qaReport;
  console.log(`\nArticle ${article.id} — "${article.draft.title}"`);
  console.log(`Status: ${article.status}`);
  if (qa) {
    console.log(`Word count: ${qa.wordCount} | internal links: ${qa.internalLinkCount} | sources: ${qa.externalLinkCount} | images: ${qa.imageCount}`);
    console.log("QA checks:");
    for (const c of qa.checks) {
      const mark = c.passed ? "PASS" : c.blocking === false ? "SKIP" : "FAIL";
      console.log(`  [${mark}] ${c.name} — ${c.detail}`);
    }
    console.log(`Overall: ${qa.passed ? "PASSED" : "FAILED"} (non-blocking checks don't affect this)`);
  }
}

function writeArticleFile(articleId: string) {
  const article = getArticle(articleId);
  if (!article) return;
  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, `${articleId}.md`);
  fs.writeFileSync(file, article.renderedMarkdown, "utf-8");
  const jsonLdFile = path.join(OUTPUT_DIR, `${articleId}.jsonld.json`);
  fs.writeFileSync(jsonLdFile, article.jsonLd, "utf-8");
  console.log(`\nWritten: ${file}\nWritten: ${jsonLdFile}`);
}

function printNarrativeSummary(docId: string, verbose = false) {
  const doc = getNarrativeDoc(docId);
  if (!doc) throw new Error(`Unknown narrative document: ${docId}`);
  console.log(`\n${doc.docType} — "${doc.title}"`);
  console.log(`id: ${doc.id}`);
  console.log(`Status: ${doc.status}`);
  if (doc.groundingCheck) {
    console.log(
      `Grounding check: ${doc.groundingCheck.passed ? "PASS" : "FAIL"}` +
        (doc.groundingCheck.ungroundedNumbers.length
          ? ` — ungrounded numbers: ${doc.groundingCheck.ungroundedNumbers.join(", ")}`
          : "")
    );
  }
  if (doc.guardrailCheck) {
    console.log(
      `Independence guardrail: ${doc.guardrailCheck.passed ? "PASS" : "FAIL"}` +
        (doc.guardrailCheck.flaggedPhrases.length ? ` — flagged: ${doc.guardrailCheck.flaggedPhrases.join(", ")}` : "")
    );
  }
  if (verbose) {
    console.log("\n--- body ---\n");
    console.log(doc.body);
  }
}

function writeNarrativeFile(docId: string) {
  const doc = getNarrativeDoc(docId);
  if (!doc) return;
  const dir = path.join(__dirname, "..", "output-narratives");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${doc.id}.${doc.docType}.md`);
  fs.writeFileSync(file, doc.body, "utf-8");
  console.log(`Written: ${file}`);
}

program.parseAsync(process.argv).catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
