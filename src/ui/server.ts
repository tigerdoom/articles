import express from "express";
import * as path from "node:path";
import * as fs from "node:fs";

import { onboardOrg } from "../pipeline/onboarding";
import { generateBrief } from "../pipeline/briefGenerator";
import { searchRedditQuestions } from "../research/redditSource";
import { ContentType, ReferenceSource } from "../types";
import { generateArticle } from "../pipeline/articleGenerator";
import { buildSite } from "../site/buildSite";
import { isVercelLinked, deployToVercel } from "./deploy";
import { getUsageSummary } from "../llm/usageTracker";
import {
  listOrgs,
  getOrg,
  listArticlesByOrg,
  getArticle,
  saveArticle,
  getBrief,
  deleteOrg,
} from "../store";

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

  app.post("/api/brief", async (req, res) => {
    try {
      const {
        orgId,
        keyword,
        additionalKeywords,
        titleTag,
        h1Heading,
        contentType,
        includeReddit,
        redditSubreddit,
        referenceSources,
      } = req.body as {
        orgId: string;
        keyword: string;
        additionalKeywords?: string[];
        titleTag?: string;
        h1Heading?: string;
        contentType?: ContentType;
        includeReddit?: boolean;
        redditSubreddit?: string;
        referenceSources?: ReferenceSource[];
      };
      const org = getOrg(orgId);
      if (!org) return res.status(404).json({ error: `Unknown org: ${orgId}` });
      if (!keyword) return res.status(400).json({ error: "keyword is required" });

      let communityQuestions;
      if (includeReddit) {
        const results = await searchRedditQuestions(keyword, { subreddit: redditSubreddit || undefined });
        communityQuestions = results.slice(0, 5).map((r) => ({ question: r.question, url: r.url, source: "reddit" as const }));
      }

      // Filter out an empty paste-in block from the dashboard (title/content
      // both blank) rather than pass a useless empty reference through.
      const cleanReferenceSources = referenceSources?.filter((r) => r.title?.trim() && r.content?.trim());

      const brief = generateBrief(org, keyword, {
        additionalKeywords,
        titleTag,
        h1Heading,
        contentType,
        communityQuestions,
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

  app.post("/api/articles/:id/approve", (req, res) => {
    const article = getArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "not found" });
    if (article.status !== "qa_passed") {
      return res.status(409).json({ error: `Refusing to approve: status is "${article.status}", not "qa_passed".` });
    }
    article.status = "approved";
    saveArticle(article);
    res.json(article);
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

  return app;
}
