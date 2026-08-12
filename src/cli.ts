#!/usr/bin/env node
import "./proxySupport";
import { Command } from "commander";
import * as fs from "node:fs";
import * as path from "node:path";

import { onboardOrg, onboardOrgManual, ManualOrgInput } from "./pipeline/onboarding";
import { generateBrief } from "./pipeline/briefGenerator";
import { searchRedditQuestions } from "./research/redditSource";
import { generateArticle } from "./pipeline/articleGenerator";
import { runTechnicalAudit } from "./audit/technicalAudit";
import { runGeoAudit } from "./geo/geoMonitor";
import { publishArticle } from "./connectors/publisher";
import { getUsageSummary } from "./llm/usageTracker";
import { buildSite } from "./site/buildSite";
import { servePreview } from "./site/previewServer";
import { createServer } from "./ui/server";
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
} from "./store";
import { AuthorProfile, CommunityQuestion, ContentType, ReferenceSource } from "./types";

/** Shared by `blg brief` and `blg run` -- reads a JSON array of {title, content, sourceUrl?} for repurposing existing content (e.g. a LinkedIn article) you already wrote. */
function maybeReadReferenceFile(referenceFile?: string): ReferenceSource[] | undefined {
  if (!referenceFile) return undefined;
  const raw = fs.readFileSync(referenceFile, "utf-8");
  const parsed = JSON.parse(raw) as ReferenceSource[];
  console.error(`Loaded ${parsed.length} reference source(s) from ${referenceFile}.`); // stderr -- see note above
  return parsed;
}

/** Shared by `blg brief` and `blg run` -- fetches and logs, or returns undefined if not requested. */
async function maybeFetchRedditQuestions(opts: {
  includeReddit?: boolean;
  redditSubreddit?: string;
  keyword: string;
}): Promise<CommunityQuestion[] | undefined> {
  if (!opts.includeReddit) return undefined;
  const results = await searchRedditQuestions(opts.keyword, { subreddit: opts.redditSubreddit });
  // stderr, not stdout: `blg brief` prints a JSON payload as its actual
  // output for scripting (e.g. `blg brief ... > brief.json`) -- an info
  // line on stdout ahead of it would corrupt that redirect. Caught by
  // testing this exact command with output piped to a file.
  console.error(
    `Found ${results.length} question-shaped Reddit result(s) for "${opts.keyword}"${
      opts.redditSubreddit ? ` in r/${opts.redditSubreddit}` : ""
    }, using top ${Math.min(results.length, 5)}.`
  );
  return results.slice(0, 5).map((r) => ({ question: r.question, url: r.url, source: "reddit" as const }));
}
import {
  generateBoardReport,
  generateFundingSubmission,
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
  .option("--title-tag <text>", "explicit SEO <title> tag, e.g. copied from a higher-ranking competitor's page")
  .option("--h1 <text>", "explicit on-page H1 heading to use")
  .option("--content-type <type>", "guide | comparison | listicle | faq | how_to | other", "guide")
  .option("--include-reddit", "search Reddit for real questions matching the keyword and feed them into the brief (needs REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET -- see README)")
  .option("--reddit-subreddit <name>", "restrict the Reddit search to one subreddit, e.g. \"HousingUK\"")
  .option("--reference-file <jsonFile>", "JSON array of {title, content, sourceUrl?} -- existing content you already wrote (e.g. a LinkedIn article) to expand into a fuller site piece")
  .description("Phase 1: turn a target keyword into a content brief -- optionally seeded with competitor SERP research, real Reddit questions, and/or your own existing content")
  .action(async (opts: {
    org: string;
    keyword: string;
    additionalKeywords?: string;
    titleTag?: string;
    h1?: string;
    contentType?: string;
    includeReddit?: boolean;
    redditSubreddit?: string;
    referenceFile?: string;
  }) => {
    const org = requireOrg(opts.org);
    const communityQuestions = await maybeFetchRedditQuestions(opts);
    const referenceSources = maybeReadReferenceFile(opts.referenceFile);
    const brief = generateBrief(org, opts.keyword, {
      additionalKeywords: opts.additionalKeywords
        ? opts.additionalKeywords.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      titleTag: opts.titleTag,
      h1Heading: opts.h1,
      contentType: (opts.contentType as ContentType) || "guide",
      communityQuestions,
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
  .option("--title-tag <text>", "explicit SEO <title> tag, e.g. copied from a higher-ranking competitor's page")
  .option("--h1 <text>", "explicit on-page H1 heading to use")
  .option("--content-type <type>", "guide | comparison | listicle | faq | how_to | other", "guide")
  .option("--include-reddit", "search Reddit for real questions matching the keyword and feed them into the brief (needs REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET -- see README)")
  .option("--reddit-subreddit <name>", "restrict the Reddit search to one subreddit, e.g. \"HousingUK\"")
  .option("--reference-file <jsonFile>", "JSON array of {title, content, sourceUrl?} -- existing content you already wrote (e.g. a LinkedIn article) to expand into a fuller site piece")
  .description("Full Phase 1 pipeline in one shot: onboard -> brief -> generate -> QA")
  .action(async (url: string, opts: {
    keyword: string;
    additionalKeywords?: string;
    titleTag?: string;
    h1?: string;
    contentType?: string;
    includeReddit?: boolean;
    redditSubreddit?: string;
    referenceFile?: string;
  }) => {
    const org = await onboardOrg(url);
    console.log(`Onboarded ${org.name} (${org.domain}), industry guess: ${org.industry}`);
    const communityQuestions = await maybeFetchRedditQuestions(opts);
    const referenceSources = maybeReadReferenceFile(opts.referenceFile);
    const brief = generateBrief(org, opts.keyword, {
      additionalKeywords: opts.additionalKeywords
        ? opts.additionalKeywords.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      titleTag: opts.titleTag,
      h1Heading: opts.h1,
      contentType: (opts.contentType as ContentType) || "guide",
      communityQuestions,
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
  .action((articleId: string) => {
    const article = getArticle(articleId);
    if (!article) throw new Error(`Unknown article: ${articleId}`);
    if (article.status !== "qa_passed") {
      console.log(`Refusing to approve: status is "${article.status}", not "qa_passed".`);
      return;
    }
    article.status = "approved";
    saveArticle(article);
    console.log(`Article ${articleId} approved. It can now be published.`);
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
  .command("audit <url>")
  .description("Phase 3: lightweight technical SEO audit of a live URL")
  .action(async (url: string) => {
    const report = await runTechnicalAudit(url);
    console.log(JSON.stringify(report, null, 2));
  });

program
  .command("geo")
  .requiredOption("--org <orgId>", "org id")
  .description("Phase 4 (scaffold): simulated GEO/AEO prompt-panel check — no live LLM calls made")
  .action(async (opts: { org: string }) => {
    const org = requireOrg(opts.org);
    const report = await runGeoAudit(org);
    console.log(JSON.stringify(report, null, 2));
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
