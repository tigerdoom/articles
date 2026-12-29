import express from "express";
import * as path from "node:path";
import * as fs from "node:fs";

import { onboardOrg } from "../pipeline/onboarding";
import { generateBrief } from "../pipeline/briefGenerator";
import { fetchReferenceFromUrl, UrlFetchBlockedError } from "../research/urlFetchSource";
import { fetchYoutubeOembed, YoutubeVideoNotFoundError } from "../research/youtubeOembed";
import { checkIndexingStatus } from "../searchconsole/indexingStatus";
import { getSearchPerformance } from "../searchconsole/searchPerformance";
import { SearchConsoleNotConfiguredError } from "../searchconsole/searchConsoleClient";
import { formatArticleForLinkedIn } from "./linkedinFormat";
import { buildLinkedInCarouselPdf } from "./linkedinCarousel";
import { ContentType, ReferenceSource } from "../types";
import { generateArticle } from "../pipeline/articleGenerator";
import { buildSite } from "../site/buildSite";
import { isVercelLinked, deployToVercel } from "./deploy";
import { getUsageSummary } from "../llm/usageTracker";
import { slugify } from "../textSlug";
import {
  listOrgs,
  getOrg,
  listArticlesByOrg,
  getArticle,
  saveArticle,
  getBrief,
  saveBrief,
  deleteOrg,
  deleteArticle,
} from "../store";
import {
  publishGuideToCompliance,
  formatComplianceSyncResult,
} from "../sync/compliancePublisher";

/**
 * Thin HTTP layer over the exact same functions the CLI calls — no
 * business logic lives here. Approve/generate/build-site all go through
 * the same gates as `blg approve` / `blg run` / `blg site build`; this is
 * a second front door onto the same house, not a parallel implementation.
 */
export function createServer() {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));

  app.get("/api/orgs", (_req, res) => {
    res.json(listOrgs());
  });

  app.delete("/api/orgs/:orgId", (req, res) => {
    const result = deleteOrg(req.params.orgId);
    if (!result.deletedOrg) return res.status(404).json({ error: `Unknown org: ${req.params.orgId}` });
    res.json(result);
  });

  app.post("/api/onboard", async (req, res) => {
    try {
      const { url } = req.body as { url: string };
      if (!url) return res.status(400).json({ error: "url is required" });
      const org = await onboardOrg(url);
      res.json(org);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  // Populates the "Add source material" fields from a URL instead of
  // requiring manual copy-paste -- but only for URLs this is actually safe
  // to fetch server-side. See urlFetchSource.ts's doc comment: this is not
  // a general scraper, and refuses outright (rather than fetching anyway)
  // for platforms like LinkedIn whose own terms prohibit automated access
  // even to your own posts. The returned title/content still land in the
  // normal editable fields below, not submitted directly -- review before
  // generating, same as a manual paste would be.
  app.post("/api/reference/fetch-url", async (req, res) => {
    try {
      const { url } = req.body as { url: string };
      if (!url) return res.status(400).json({ error: "url is required" });
      const fetched = await fetchReferenceFromUrl(url);
      res.json(fetched);
    } catch (e) {
      if (e instanceof UrlFetchBlockedError) {
        return res.status(422).json({ error: e.message, blocked: true });
      }
      res.status(500).json({ error: (e as Error).message });
    }
  });

  // Backs the article modal's "Insert video" tool -- confirms a real,
  // embeddable YouTube video exists at the pasted URL and returns its real
  // title before app.js lets a reviewer insert it. Same shape as
  // /api/reference/fetch-url just above: verify server-side, hand back
  // real data, never fabricate what couldn't be confirmed.
  app.get("/api/video/oembed", async (req, res) => {
    try {
      const url = String(req.query.url || "");
      if (!url) return res.status(400).json({ error: "url is required" });
      const video = await fetchYoutubeOembed(url);
      res.json(video);
    } catch (e) {
      if (e instanceof YoutubeVideoNotFoundError) {
        return res.status(404).json({ error: e.message });
      }
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.post("/api/brief", async (req, res) => {
    try {
      const {
        orgId,
        keyword,
        additionalKeywords,
        contentType,
        referenceSources,
      } = req.body as {
        orgId: string;
        keyword: string;
        additionalKeywords?: string[];
        contentType?: ContentType;
        referenceSources?: ReferenceSource[];
      };
      const org = getOrg(orgId);
      if (!org) return res.status(404).json({ error: `Unknown org: ${orgId}` });
      if (!keyword) return res.status(400).json({ error: "keyword is required" });

      // Filter out an empty paste-in block from the dashboard (title/content
      // both blank) rather than pass a useless empty reference through.
      const cleanReferenceSources = referenceSources?.filter((r) => r.title?.trim() && r.content?.trim());

      const brief = generateBrief(org, keyword, {
        additionalKeywords,
        contentType,
        referenceSources: cleanReferenceSources?.length ? cleanReferenceSources : undefined,
      });
      res.json(brief);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.post("/api/generate", async (req, res) => {
    try {
      const { briefId } = req.body as { briefId: string };
      const brief = getBrief(briefId);
      if (!brief) return res.status(404).json({ error: `Unknown brief: ${briefId}` });
      const org = getOrg(brief.orgId);
      if (!org) return res.status(404).json({ error: `Unknown org: ${brief.orgId}` });
      const article = await generateArticle(org, brief);
      res.json(article);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.get("/api/orgs/:orgId/articles", (req, res) => {
    res.json(listArticlesByOrg(req.params.orgId));
  });

  app.get("/api/articles/:id", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    res.json(article);
  });

  // Backs the article modal's "SEO details" section -- targetKeyword/
  // secondaryKeywords live on the ContentBrief, not the Article, so the
  // modal needs a second fetch alongside GET /api/articles/:id to show them.
  app.get("/api/articles/:id/brief", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    const brief = getBrief(article.briefId);
    if (!brief) return res.status(404).json({ error: `Brief ${article.briefId} not found` });
    res.json(brief);
  });

  app.post("/api/articles/:id/approve", async (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    if (article.status !== "qa_passed") {
      return res.status(409).json({ error: `Refusing to approve: status is "${article.status}", not "qa_passed".` });
    }
    article.status = "approved";
    saveArticle(article);
    // Fire the Directory sync as a side-effect of approve. Never blocks or
    // reverses the approval: the article is already approved locally, and
    // the sync result is returned alongside so the UI can show it. A failure
    // here is retryable via `blg sync-guide <id>`.
    const org = getOrg(article.orgId);
    const complianceSync = org
      ? await publishGuideToCompliance(article, org)
      : { ok: false as const, skipped: false as const, detail: `Unknown org: ${article.orgId}` };
    res.json({ article, complianceSync, complianceSyncMessage: formatComplianceSyncResult(complianceSync) });
  });

  // Lets a reviewer highlight and add links (or make any other small text
  // fix) to an article's body before hitting Approve, straight from the
  // dashboard modal -- rather than the only prior options being "accept
  // the draft as generated" or "hand-edit data/store.json". Deliberately
  // just overwrites renderedMarkdown, the exact field render.ts (site
  // builder) and buildJsonLd's citation both already read at build time --
  // no separate "edited" flag or re-render pipeline to keep in sync. Same
  // published guard as delete: a live article shouldn't silently change
  // out from under its already-deployed page without an explicit rebuild.
  app.patch("/api/articles/:id/content", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    if (article.status === "published") {
      return res.status(409).json({
        error: `Refusing to edit: "${article.draft.title}" is already published. Content edits here only affect the next site build, and a published article's live page won't change until you rebuild + redeploy anyway.`,
      });
    }
    const { renderedMarkdown } = req.body as { renderedMarkdown?: string };
    if (typeof renderedMarkdown !== "string" || !renderedMarkdown.trim()) {
      return res.status(400).json({ error: "renderedMarkdown is required and can't be empty" });
    }
    article.renderedMarkdown = renderedMarkdown;
    saveArticle(article);
    res.json(article);
  });

  // Lets a reviewer strengthen an already-generated article's SEO surface
  // area -- meta title, meta description source, and the underlying
  // brief's target/secondary keywords -- without touching the H1 or
  // renderedMarkdown body. Deliberately does NOT accept `title`: the H1 is
  // exactly what slugify() (render.ts) derives the article's live URL
  // from at every build, so changing it on an already-approved/deployed
  // article would silently mint a new URL on the next build and orphan
  // whatever's already indexed at the old one (see the Search Console
  // work earlier -- real, verified indexing that a casual title edit
  // would throw away). Rewording the body/headings for keyword strength
  // is still possible via /content above; the H1 itself just isn't part
  // of this endpoint's contract.
  app.patch("/api/articles/:id/seo", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    if (article.status === "published") {
      return res.status(409).json({
        error: `Refusing to edit: "${article.draft.title}" is already published. SEO edits here only affect the next site build.`,
      });
    }
    const { titleTag, bluf, targetKeyword, secondaryKeywords } = req.body as {
      titleTag?: string;
      bluf?: string;
      targetKeyword?: string;
      secondaryKeywords?: string[];
    };

    if (typeof titleTag === "string") article.draft.titleTag = titleTag.trim() || undefined;
    if (typeof bluf === "string" && bluf.trim()) article.draft.bluf = bluf.trim();
    saveArticle(article);

    // targetKeyword/secondaryKeywords live on the ContentBrief, not the
    // Article itself (see types.ts) -- they don't rewrite prose that's
    // already been generated, but they do feed this site's own
    // keyword-overlap "Related reading" and topic-pill categorization
    // (buildSite.ts/render.ts) on the next build, so a real edit here has
    // a real, if narrower, effect.
    const brief = getBrief(article.briefId);
    if (brief && (typeof targetKeyword === "string" || Array.isArray(secondaryKeywords))) {
      if (typeof targetKeyword === "string" && targetKeyword.trim()) brief.targetKeyword = targetKeyword.trim();
      if (Array.isArray(secondaryKeywords)) brief.secondaryKeywords = secondaryKeywords.map((k) => k.trim()).filter(Boolean);
      saveBrief(brief);
    }

    res.json({ article, brief: brief ?? null });
  });

  // Backs the article modal's "Copy for LinkedIn" tool -- dashboard-only,
  // never touches the public static site. See linkedinFormat.ts's doc
  // comment for exactly what this can and can't do (verified directly
  // against LinkedIn's real editor: text formatting survives paste,
  // images/video do not and are never claimed to).
  app.get("/api/articles/:id/linkedin", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    try {
      res.json(formatArticleForLinkedIn(article));
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  // Backs the article modal's "Download LinkedIn carousel" button --
  // dashboard-only, never touches the public static site. Builds a real
  // PDF on the fly (see linkedinCarousel.ts) from content already in the
  // article; nothing here posts to LinkedIn itself -- that upload step is
  // manual, same reasoning as the "Copy for LinkedIn" tool above.
  app.get("/api/articles/:id/linkedin-carousel.pdf", async (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    const org = getOrg(article.orgId);
    if (!org) return res.status(404).json({ error: `Unknown org: ${article.orgId}` });
    try {
      const { buffer } = await buildLinkedInCarouselPdf(article, org);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${article.id}-linkedin-carousel.pdf"`);
      res.send(buffer);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.delete("/api/articles/:id", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    if (article.status === "published") {
      return res.status(409).json({
        error: `Refusing to delete: "${article.draft.title}" is already published. Remove it from the site build/deploy first.`,
      });
    }
    deleteArticle(req.params.id);
    res.json({ deleted: true });
  });

  app.post("/api/site/build", async (req, res) => {
    try {
      const { baseUrl, orgId } = req.body as { baseUrl: string; orgId?: string };
      if (!baseUrl) return res.status(400).json({ error: "baseUrl is required" });
      const outDir = path.join(__dirname, "..", "..", "site");
      const result = await buildSite({ baseUrl, outDir, orgId });
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.get("/api/site/deploy-status", (_req, res) => {
    const siteDir = path.join(__dirname, "..", "..", "site");
    res.json({
      siteDir,
      linked: fs.existsSync(siteDir) && isVercelLinked(siteDir),
      hasToken: !!process.env.VERCEL_TOKEN,
    });
  });

  app.post("/api/site/deploy", async (_req, res) => {
    const siteDir = path.join(__dirname, "..", "..", "site");
    const result = await deployToVercel(siteDir);
    res.json(result);
  });

  app.get("/api/usage", (_req, res) => {
    res.json(getUsageSummary());
  });

  // Real Google Search Console data -- see searchConsoleClient.ts's doc
  // comment for why an unconfigured service account is a 409 (a clear,
  // actionable "set this up first") rather than a silently empty/simulated
  // result the way an unconfigured image provider degrades elsewhere in
  // this codebase. "Is Google indexing this" has no safe fake default.
  app.get("/api/searchconsole/status", async (req, res) => {
    try {
      const url = String(req.query.url || "");
      if (!url) return res.status(400).json({ error: "url is required" });
      const result = await checkIndexingStatus(url);
      res.json(result);
    } catch (e) {
      if (e instanceof SearchConsoleNotConfiguredError) {
        return res.status(409).json({ error: e.message, notConfigured: true });
      }
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.get("/api/searchconsole/performance", async (req, res) => {
    try {
      const days = req.query.days ? Number(req.query.days) : 28;
      const rows = await getSearchPerformance(days);
      // Google's rows only ever have the full URL ("page") -- fine for the
      // API, unreadable in a table where every row shares the same long
      // https://articles.tricitylabs.com/articles/... prefix and only the
      // slug at the very end differs. Match that trailing slug against
      // every known article's own slug (same slugify() call the site build
      // uses to generate it) so the dashboard can show the actual title
      // instead, without asking Search Console to know about titles at all.
      const slugToTitle = new Map<string, string>();
      for (const org of listOrgs()) {
        for (const article of listArticlesByOrg(org.id)) {
          const slug = slugify(article.draft.title, 80) || article.id;
          slugToTitle.set(slug, article.draft.titleTag || article.draft.title);
        }
      }
      const enriched = rows.map((r) => {
        const slug = r.page.replace(/\/+$/, "").split("/").pop() ?? "";
        return { ...r, title: slugToTitle.get(slug) ?? null };
      });
      res.json(enriched);
    } catch (e) {
      if (e instanceof SearchConsoleNotConfiguredError) {
        return res.status(409).json({ error: e.message, notConfigured: true });
      }
      res.status(500).json({ error: (e as Error).message });
    }
  });

  return app;
}
