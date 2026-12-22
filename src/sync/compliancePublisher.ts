import { createHmac } from "node:crypto";
import { Article, OrgProfile } from "../types";
import { slugify } from "../textSlug";
import { classifyGuideCategory, GuideCategorySlug } from "./guideCategoryClassifier";
import { generateGuideSummary } from "./guideSummarizer";
import { findGuideHeroImage } from "./guideHeroImage";
import { isGeminiConfigured } from "./geminiClient";

/**
 * Publishes an approved article as a guide on compliance.tricitylabs.com.
 *
 * Path C pipeline (since Phase 3):
 *   1. Gemini classifies the article into one of 15 directory categories
 *      (src/sync/guideCategoryClassifier.ts).
 *   2. Gemini generates a 400-500 word plain-practical summary with
 *      substantively different wording from the original — different
 *      vendor + different prompt produce text Google treats as distinct
 *      content, so BOTH compliance.* and articles.* stay indexable
 *      (src/sync/guideSummarizer.ts).
 *   3. The configured image provider (Unsplash preferred) finds a
 *      topic-relevant hero photo URL; falls back to the Directory's
 *      static /guides/<category>.jpg when no provider is configured
 *      (src/sync/guideHeroImage.ts).
 *   4. The payload is POSTed to /api/v1/guides/sync with HMAC-SHA256
 *      over `${unix_timestamp}.${rawBody}` using GUIDES_SYNC_SECRET.
 *      The Directory's per-category archive model (migration
 *      20261221000029_guides_category_archive.sql) will archive the
 *      previous current for that category and promote this one in its
 *      place.
 *
 * Side-effect of approve, never a gate on it: if the sync fails, the
 * article is still approved locally and the caller logs the failure so
 * the admin can retry with `blg sync-guide <articleId>`.
 */

const DEFAULT_SYNC_URL = "https://compliance.tricitylabs.com/api/v1/guides/sync";
const DEFAULT_ARTICLE_BASE_URL = "https://articles.tricitylabs.com";
const DEFAULT_GUIDES_PUBLIC_BASE = "https://compliance.tricitylabs.com";

export type ComplianceSyncResult =
  | {
      ok: true;
      action: "created" | "updated";
      remoteId: string;
      slug: string;
      url: string;
      categorySlug: GuideCategorySlug;
      archivedSlug: string | null;
    }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; skipped: false; status?: number; detail: string };

/**
 * Build the sync payload from an Article + its OrgProfile. Asynchronous
 * since Phase 3 — the payload now includes:
 *
 *   • category_slug: from Gemini classification
 *   • body_markdown: a Gemini-generated 400-500 word summary (NOT the
 *     long-form article's rendered markdown — that would be a duplicate
 *     of articles.* under Google's duplicate detection)
 *   • hero_image_url: from the configured image provider, or null
 *     (fall back to Directory's static /guides/<category>.jpg)
 *   • related_article_url: canonical URL of the long-form article on
 *     articles.*, rendered by the Directory as "Read the full guide →"
 *
 * Exported for `blg sync-guide --dry-run` so an admin can see the exact
 * payload (including the Gemini classification and summary) before any
 * live sync.
 */
export async function prepareCompliancePayload(
  article: Article,
  _org: OrgProfile,
  overrideCategory?: GuideCategorySlug,
): Promise<Record<string, unknown>> {
  const slug = slugify(article.draft.title, 80) || article.id;
  const articleBaseUrl = (process.env.ARTICLES_BASE_URL || DEFAULT_ARTICLE_BASE_URL).replace(/\/$/, "");
  const relatedArticleUrl = `${articleBaseUrl}/articles/${slug}`;

  // 1. Classify.
  //
  // overrideCategory wins if given — the caller (typically a Phase 5
  // category-refresh scheduled job) KNOWS the target category because
  // the article was generated for a specific category pool. Gemini
  // classification from article content alone can misroute when the
  // keyword is generic ("property services" reads as compliance-
  // consultancy to the classifier even when it originated from the
  // other-property-services pool). Trusting the originating intent
  // over post-hoc content inference is the safer path.
  //
  // When no override is passed (manual `blg run` + `blg sync-guide`,
  // i.e. one-off human-driven work with no pre-known target), Gemini
  // classifies from the article content as before.
  const categorySlug = overrideCategory ?? (await classifyGuideCategory(article.draft));

  // 2. Summarise (Gemini). The summary IS body_markdown — this is the
  // crux of Path C: compliance.* publishes the summary, not the long
  // article.
  const bodyMarkdown = await generateGuideSummary({ article, fullArticleUrl: relatedArticleUrl });

  // 3. Hero image (optional — falls back to static category image on the
  // Directory side if null).
  const heroImageUrl = await findGuideHeroImage(categorySlug, article.draft.title);

  return {
    external_id: article.id,
    slug,
    title: article.draft.title,
    summary: article.draft.bluf,
    body_markdown: bodyMarkdown,
    category_slug: categorySlug,
    hero_image_url: heroImageUrl,
    related_article_url: relatedArticleUrl,
    seo_title: article.draft.titleTag ?? null,
    seo_description: null,
    // No canonical_url — under Path C both surfaces are self-canonical
    // because their text differs. The Directory's frontend will emit a
    // self-canonical <link rel="canonical"> if this is null.
    canonical_url: null,
    published: true,
    source_metadata: {
      org_id: article.orgId,
      brief_id: article.briefId,
      generated_by: article.generatedBy ?? "unknown",
      author_id: article.authorId ?? null,
      qa_passed: article.qaReport?.passed ?? null,
      word_count: article.qaReport?.wordCount ?? null,
      synced_at: new Date().toISOString(),
      summarized_by: "gemini-3.5-flash-lite",
    },
  };
}

/**
 * Sign the raw body with HMAC-SHA256. Exported for testing / dry-run.
 */
export function signCompliancePayload(rawBody: string, secret: string): { signature: string; timestamp: string } {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const hex = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return { signature: `v1=${hex}`, timestamp };
}

/**
 * POST the article as a guide to compliance.tricitylabs.com. Returns a
 * structured result; never throws (callers log the outcome and carry on).
 *
 * Skipped (not an error) when either required secret is missing:
 *   • GUIDES_SYNC_SECRET — HMAC signing key for the Directory endpoint.
 *   • GEMINI_API_KEY     — needed for classification + summarisation,
 *     which Path C requires. Sending the long article's markdown as the
 *     summary would create a duplicate-content situation, so we refuse
 *     the sync rather than silently degrade.
 *
 * This matches the pattern elsewhere in the codebase: an unconfigured
 * dependency is a supported, fully-functional state (sync just doesn't
 * happen), not an error state.
 */
export async function publishGuideToCompliance(
  article: Article,
  org: OrgProfile,
  overrideCategory?: GuideCategorySlug,
): Promise<ComplianceSyncResult> {
  const secret = process.env.GUIDES_SYNC_SECRET;
  if (!secret) {
    return {
      ok: false,
      skipped: true,
      reason: "GUIDES_SYNC_SECRET not set — set it in .env.local to enable syncing guides to compliance.tricitylabs.com.",
    };
  }
  if (!isGeminiConfigured()) {
    return {
      ok: false,
      skipped: true,
      reason: "GEMINI_API_KEY not set — required for Path C summary + classification. Free key at https://aistudio.google.com/apikey.",
    };
  }

  const url = process.env.GUIDES_SYNC_URL || DEFAULT_SYNC_URL;

  let payload: Record<string, unknown>;
  try {
    payload = await prepareCompliancePayload(article, org, overrideCategory);
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      detail: `Failed to prepare payload (Gemini classify/summarise or image lookup): ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const rawBody = JSON.stringify(payload);
  const { signature, timestamp } = signCompliancePayload(rawBody, secret);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tricity-signature": signature,
        "x-tricity-timestamp": timestamp,
      },
      body: rawBody,
    });
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      detail: `Network error reaching ${url}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      skipped: false,
      status: res.status,
      detail: `${url} returned ${res.status}: ${text.slice(0, 500)}`,
    };
  }

  type SuccessBody = {
    data: {
      action: "created" | "updated";
      id: string;
      slug: string;
      external_id: string;
      category_slug: GuideCategorySlug;
      archived_slug: string | null;
    };
  };
  const body = (await res.json().catch(() => null)) as SuccessBody | null;
  if (!body?.data) {
    return {
      ok: false,
      skipped: false,
      status: res.status,
      detail: `${url} returned ${res.status} but body wasn't the expected shape.`,
    };
  }

  const guidesBaseUrl = (process.env.GUIDES_SYNC_PUBLIC_BASE || DEFAULT_GUIDES_PUBLIC_BASE).replace(/\/$/, "");
  return {
    ok: true,
    action: body.data.action,
    remoteId: body.data.id,
    slug: body.data.slug,
    url: `${guidesBaseUrl}/guides/${body.data.slug}`,
    categorySlug: body.data.category_slug,
    archivedSlug: body.data.archived_slug,
  };
}

/**
 * Helper for callers (CLI + UI) to turn a ComplianceSyncResult into a
 * single human-readable line, consistent across both entry points.
 */
export function formatComplianceSyncResult(result: ComplianceSyncResult): string {
  if (result.ok) {
    const archivedNote = result.archivedSlug ? ` (archived previous: ${result.archivedSlug})` : "";
    return `Synced to compliance.tricitylabs.com (${result.action}, category=${result.categorySlug}${archivedNote}): ${result.url}`;
  }
  if (result.skipped) return `Compliance sync skipped: ${result.reason}`;
  return `Compliance sync failed${result.status ? ` (HTTP ${result.status})` : ""}: ${result.detail}`;
}
