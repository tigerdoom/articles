import * as fs from "node:fs";
import * as path from "node:path";
import { listOrgs, listArticlesByOrg, getOrg, getBrief } from "../store";
import { renderArticlePage, visibleTitle, renderIndexPage, renderMethodologyPage, STYLE_CSS, SEARCH_JS, RelatedArticleRef } from "./render";
import { buildMethodologyPdf } from "./methodologyPdf";
import { getSiteBrand } from "./brandConfig";
import { articleMediaDir } from "../images/resolveImages";
import { slugify } from "../textSlug";
import { MOVED_ARTICLES, isMoved, relinkMoved } from "./movedArticles";

export const METHODOLOGY_PDF_FILENAME = "tricity-labs-methodology.pdf";
import { Article, OrgProfile } from "../types";

/**
 * Only "approved" articles are ever built into the site — same rule as
 * publishArticle() in connectors/publisher.ts. This is the one function
 * that turns local content into something the public can reach, so it
 * inherits the same human-sign-off gate rather than introducing a
 * separate, looser one.
 */
function getApprovedArticles(orgId?: string): { org: OrgProfile; articles: Article[] }[] {
  const orgs = orgId ? [getOrg(orgId)].filter((o): o is OrgProfile => !!o) : listOrgs();
  return orgs.map((org) => ({
    org,
    articles: listArticlesByOrg(org.id).filter((a) => a.status === "approved" && !isMoved(slugify(a.draft.title, 80))),
  }));
}

export interface BuildSiteResult {
  outDir: string;
  articleCount: number;
  skippedCount: number;
  baseUrl: string;
}

export async function buildSite(params: { baseUrl: string; outDir: string; orgId?: string }): Promise<BuildSiteResult> {
  const { outDir } = params;
  const baseUrl = params.baseUrl.replace(/\/$/, "");

  const groups = getApprovedArticles(params.orgId);
  const allArticlesConsidered = params.orgId
    ? listArticlesByOrg(params.orgId).length
    : groups.reduce((s, g) => s + listArticlesByOrg(g.org.id).length, 0);
  const approvedCount = groups.reduce((s, g) => s + g.articles.length, 0);

  fs.mkdirSync(outDir, { recursive: true });
  // Every build is a full, clean regeneration -- not an incremental add.
  // Without this, an article that falls out of scope (unapproved again,
  // or excluded by --org) leaves its old page sitting in articles/,
  // unlinked from the index but still directly reachable by URL. Found
  // this the hard way: scoping a build to one org still left the
  // previous org's pages live on disk.
  fs.rmSync(path.join(outDir, "articles"), { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "articles"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "style.css"), STYLE_CSS, "utf-8");
  // Backs the index page's topic-pill/search filter bar (see render.ts) --
  // a no-op include on pages that don't have those elements, so it's fine
  // that only the index page actually references it.
  fs.writeFileSync(path.join(outDir, "search.js"), SEARCH_JS, "utf-8");
  // Every link/canonical/sitemap URL in this codebase is deliberately
  // extension-less (/articles/<slug>, not /articles/<slug>.html) -- better
  // for SEO, matches how a real site presents URLs. But the actual files
  // on disk are <slug>.html, and Vercel's default static serving requires
  // an exact match including the extension -- without this config, every
  // single article link 404s (confirmed live: this was the cause of a
  // real "404 NOT_FOUND" on every article link on articles.tricitylabs.com).
  // cleanUrls tells Vercel to serve <slug>.html when <slug> is requested.
  // Written on every build so it can never be accidentally left out.
  fs.writeFileSync(path.join(outDir, "vercel.json"), JSON.stringify({ cleanUrls: true, trailingSlash: false, redirects: [
    { source: "/articles", destination: "/", permanent: true },
    ...Object.entries(MOVED_ARTICLES).map(([slug, destination]) => ({ source: `/articles/${slug}`, destination, permanent: true })),
  ] }, null, 2), "utf-8");

  // Brand assets (currently just the logo) -- copied fresh on every build,
  // same "full clean regeneration" rule as everything else in this
  // function. Scoped per-org since getSiteBrand() returns undefined for
  // any org that isn't Tricity Labs; nothing is copied/broken for those.
  // Skipped entirely when logoSrc is a full URL (currently the case -- see
  // brandConfig.ts's doc comment) since render.ts links to that URL
  // directly and there's no local file to copy.
  fs.mkdirSync(path.join(outDir, "images"), { recursive: true });
  const primaryOrgForBrand = groups.find((g) => g.articles.length > 0)?.org ?? groups[0]?.org;
  const brand = primaryOrgForBrand ? getSiteBrand(primaryOrgForBrand.domain) : undefined;
  if (brand && !brand.logoSrc.startsWith("http")) {
    const logoSrc = path.join(__dirname, "assets", brand.logoSrc);
    if (fs.existsSync(logoSrc)) {
      fs.copyFileSync(logoSrc, path.join(outDir, "images", brand.logoSrc));
    }
  }

  const allRenderedPages: ReturnType<typeof renderArticlePage>[] = [];
  const primaryOrg = groups[0]?.org;

  for (const { org, articles } of groups) {
    // Precomputed once per org, before any single article is rendered, so
    // "related reading" (renderArticlePage's relatedArticles param) can
    // compare each article's keywords against every OTHER approved
    // article's -- something a single-article-at-a-time render call has no
    // way to see on its own. `keywords` (full targetKeyword +
    // secondaryKeywords phrases) still feeds renderArticlePage's topic
    // categorization and search box, same as before. `tokens` is a
    // separate, coarser word-level breakdown used only for the overlap
    // calculation just below -- see why immediately after this block.
    const articleMeta = articles.map((article) => {
      const brief = getBrief(article.briefId);
      const keywords = [brief?.targetKeyword, ...(brief?.secondaryKeywords ?? [])]
        .filter((k): k is string => !!k && k.trim().length > 0)
        .map((k) => k.toLowerCase().trim());
      return {
        id: article.id,
        slug: slugify(article.draft.title, 80) || article.id,
        title: visibleTitle(article),
        createdAt: article.createdAt,
        keywords,
        tokens: extractSignalTokens(`${article.draft.title} ${brief?.targetKeyword ?? ""}`),
      };
    });

    // Real generated briefs turned out to have near-unique targetKeyword
    // phrases per article, and secondaryKeywords are just that same
    // phrase with a templated suffix appended ("... guide", "... for
    // finance") -- exact full-phrase matching against those found zero
    // overlap across all 30 real approved articles when first tried, not
    // because the articles aren't actually related but because the
    // keyword *data* doesn't naturally repeat verbatim across pieces.
    // Word-level tokens fix that (two titles about "damp" both count,
    // even with different surrounding phrasing) -- but on a site whose
    // entire corpus is UK social housing, words like "housing" or
    // "providers" would then show up as "shared" between nearly every
    // pair of articles, which isn't a meaningful signal, just corpus-wide
    // noise. This document-frequency filter drops any token appearing in
    // more than 40% of this org's approved articles before counting
    // overlap -- self-adjusting to whatever this org's real content looks
    // like, rather than a hand-maintained list of "too generic" words
    // that would need updating by hand as the corpus grows.
    const df = new Map<string, number>();
    for (const m of articleMeta) {
      for (const t of new Set(m.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
    }
    const total = articleMeta.length || 1;
    const signalSets = new Map<string, Set<string>>(
      articleMeta.map((m) => [m.id, new Set(m.tokens.filter((t) => (df.get(t) ?? 0) / total <= 0.4))])
    );

    for (const article of articles) {
      const self = articleMeta.find((m) => m.id === article.id)!;
      // Top 3 other articles by shared-signal-token count, ties broken
      // toward the more recent piece. Zero-overlap matches are excluded
      // entirely rather than padded with unrelated articles -- an article
      // with no real match on this site simply gets no "Related reading"
      // block at all (see buildRelatedReadingHtml's own doc comment).
      const relatedArticles: RelatedArticleRef[] = articleMeta
        .filter((m) => m.id !== article.id)
        .map((m) => ({ slug: m.slug, title: m.title, createdAt: m.createdAt, overlap: countOverlap(signalSets.get(article.id)!, signalSets.get(m.id)!) }))
        .filter((m) => m.overlap > 0)
        .sort((a, b) => b.overlap - a.overlap || (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 3)
        .map((m) => ({ slug: m.slug, title: m.title }));

      const page = renderArticlePage(article, org, baseUrl, { relatedArticles, keywords: self.keywords });
      fs.writeFileSync(path.join(outDir, "articles", `${page.slug}.html`), relinkMoved(page.html, baseUrl), "utf-8");
      allRenderedPages.push(page);

      // Real photos resolved once at generation time (see
      // images/resolveImages.ts) live in data/media/<articleId>/ and get
      // copied fresh into every build -- never re-fetched from
      // Pexels/Pixabay here, so a site build works fully offline and
      // never re-triggers the provider's rate limit. Older articles that
      // predate this feature (or that resolved to zero images) simply
      // have no directory to copy, which is fine -- renderedMarkdown
      // already only references images that were actually resolved.
      if (article.resolvedImages?.length) {
        const srcDir = articleMediaDir(article.id);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, path.join(outDir, "images", article.id), { recursive: true });
        }
      }
    }
  }

  if (primaryOrg) {
    const indexHtml = renderIndexPage(allRenderedPages, primaryOrg, baseUrl);
    fs.writeFileSync(path.join(outDir, "index.html"), indexHtml, "utf-8");
  } else {
    fs.writeFileSync(
      path.join(outDir, "index.html"),
      `<!doctype html><html><body><p>No approved articles yet.</p></body></html>`,
      "utf-8"
    );
  }

  // Hand-authored trust/resource page (methodologyContent.ts) -- written
  // whenever there's an org to attribute it to, independent of whether
  // any articles are approved yet. Not gated behind the article pipeline
  // because it isn't generated per keyword; see that file for why.
  const sitemapPaths: SitemapEntry[] = allRenderedPages.map((p) => ({ path: `articles/${p.slug}`, lastmod: p.updatedAt }));
  if (primaryOrg) {
    // Real, downloadable, text-extractable PDF companion to the page --
    // generated from the exact same content, with real Title/Author/
    // Subject metadata so it's indexable and shows a sensible title in
    // search results (see methodologyPdf.ts for the full reasoning).
    fs.mkdirSync(path.join(outDir, "downloads"), { recursive: true });
    const pdfBuffer = await buildMethodologyPdf(primaryOrg);
    const pdfPath = `downloads/${METHODOLOGY_PDF_FILENAME}`;
    fs.writeFileSync(path.join(outDir, pdfPath), pdfBuffer);
    sitemapPaths.push({ path: pdfPath });

    const methodologyHtml = renderMethodologyPage(primaryOrg, baseUrl, `${baseUrl}/${pdfPath}`);
    fs.writeFileSync(path.join(outDir, "methodology.html"), methodologyHtml, "utf-8");
    sitemapPaths.push({ path: "methodology" });
  }

  writeSitemap(outDir, baseUrl, sitemapPaths);
  writeRobotsTxt(outDir, baseUrl);
  if (primaryOrg) writeFeed(outDir, baseUrl, primaryOrg, allRenderedPages);

  return {
    outDir,
    articleCount: approvedCount,
    skippedCount: allArticlesConsidered - approvedCount,
    baseUrl,
  };
}

function countOverlap(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const k of a) if (b.has(k)) count++;
  return count;
}

// Small, fixed, universal-English stopword list only -- deliberately not
// site- or domain-specific (that's what the per-build document-frequency
// filter above is for instead, since "generic for this corpus" isn't the
// same list as "generic English words" and shifts as the corpus grows).
const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "is", "are", "with", "your", "why",
  "how", "what", "will", "now", "more", "than", "ever", "without", "up", "at", "by", "from", "this",
  "that", "these", "those", "it", "as", "be", "can", "do", "does", "did", "has", "have", "had", "not",
  "no", "so", "if", "when", "where", "guide", "guides", "practical", "complete", "plain", "language",
  "best", "practices", "checklist",
]);

function extractSignalTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

interface SitemapEntry {
  path: string;
  /** Only set where there is a real revision date -- a made-up "today" on every build teaches Google to ignore the field. */
  lastmod?: string;
}

function writeSitemap(outDir: string, baseUrl: string, entries: SitemapEntry[]): void {
  // The index changes whenever any article does.
  const newest = entries.map((e) => e.lastmod).filter((d): d is string => !!d).sort().pop();
  const urls = [{ path: "", lastmod: newest }, ...entries]
    .map((e) => `  <url><loc>${baseUrl}/${e.path}</loc>${e.lastmod ? `<lastmod>${e.lastmod.slice(0, 10)}</lastmod>` : ""}</url>`)
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  fs.writeFileSync(path.join(outDir, "sitemap.xml"), xml, "utf-8");
}

function writeRobotsTxt(outDir: string, baseUrl: string): void {
  fs.writeFileSync(path.join(outDir, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`, "utf-8");
}

/**
 * RSS 2.0 feed, written on every build alongside sitemap.xml -- same
 * "regenerated fresh every time, never hand-edited" rule. This is what
 * actually gets a site into other sites' RSS aggregators/readers: most
 * "submit your feed" directories and industry news aggregators just want
 * a working /feed.xml URL to point at, and feed readers auto-discover it
 * via the <link rel="alternate"> tag in layout() below rather than needing
 * to be told the exact URL. RSS's required pubDate format is RFC 822, not
 * ISO 8601 -- toUTCString() is the one built-in Date method that already
 * produces it (e.g. "Mon, 19 Aug 2026 09:07:00 GMT").
 */
function writeFeed(outDir: string, baseUrl: string, org: OrgProfile, pages: { slug: string; title: string; description: string; publishedAt: string }[]): void {
  const sorted = pages.slice().sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  const items = sorted
    .map((p) => {
      const link = `${baseUrl}/articles/${p.slug}`;
      return `  <item>
    <title>${escapeXml(p.title)}</title>
    <link>${link}</link>
    <guid isPermaLink="true">${link}</guid>
    <description>${escapeXml(p.description)}</description>
    <pubDate>${new Date(p.publishedAt).toUTCString()}</pubDate>
  </item>`;
    })
    .join("\n");

  const lastBuildDate = sorted[0] ? new Date(sorted[0].publishedAt).toUTCString() : new Date().toUTCString();

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${escapeXml(org.name)} — Articles</title>
  <link>${baseUrl}</link>
  <description>Articles and guides from ${escapeXml(org.name)}.</description>
  <language>en-gb</language>
  <lastBuildDate>${lastBuildDate}</lastBuildDate>
${items}
</channel>
</rss>
`;
  fs.writeFileSync(path.join(outDir, "feed.xml"), xml, "utf-8");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
