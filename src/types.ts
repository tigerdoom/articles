/**
 * Core domain types for the content engine.
 *
 * This mirrors the multi-tenant model from BLG_Build_Spec.docx Section 3:
 * every other module (content, publishing, audit, GEO, backlinks) keys off
 * an OrgProfile.
 */

export type CmsType = "wordpress" | "shopify" | "webflow" | "wix" | "generic_api";

/**
 * A real, named person behind the content -- the core of E-E-A-T
 * (Experience, Expertise, Authoritativeness, Trust). Deliberately never
 * auto-generated or defaulted to a fabricated name: this codebase treats
 * a fake byline as a worse trust signal than no byline at all, consistent
 * with the "non-fabricated claims" rule enforced everywhere else
 * (grounding check, independence guardrail, sourced citations). Populate
 * via `blg set-authors` with real details.
 */
export interface AuthorProfile {
  id: string;
  name: string;
  title: string; // e.g. "Head of Measurement & Verification"
  credentials?: string; // e.g. "BS 40101 practitioner, 10 years in retrofit M&V"
  bio: string;
  linkedinUrl?: string;
}

export interface OrgProfile {
  id: string;
  domain: string;
  name: string;
  industry: string;
  brandColors: string[];
  toneDescriptors: string[];
  products: string[];
  internalPages: string[]; // candidate internal-link targets discovered during crawl
  cmsType: CmsType;
  createdAt: string;
  /** Real people who can be credited as article authors. Empty/absent until set via `blg set-authors`. */
  authors?: AuthorProfile[];
}

/**
 * The content shape/intent to write toward. Maps to what actually ranks
 * for a query -- a "comparison" page has a very different ideal structure
 * than a "how_to" -- so this is a first-class input, not an afterthought.
 * Currently used as a framing instruction to the LLM (see
 * anthropicProvider.ts / mockProvider.ts); the underlying article template
 * in renderer.ts stays fixed for now rather than forking per type.
 */
export type ContentType = "guide" | "comparison" | "listicle" | "faq" | "how_to" | "other";

/**
 * Content you already own and wrote (e.g. a LinkedIn article), pasted in
 * as real source material to expand into a fuller site article -- never
 * scraped from a third party, so there's no ToS question the way pulling
 * this live from LinkedIn's platform would raise (see README). The LLM is
 * instructed to build on this and stay factually consistent with it, not
 * to just restate it.
 */
export interface ReferenceSource {
  title: string;
  content: string;
  /** The original's URL (e.g. the LinkedIn post) -- cited as a source on the new article when set. */
  sourceUrl?: string;
}

export interface ContentBrief {
  id: string;
  orgId: string;
  targetKeyword: string;
  secondaryKeywords: string[];
  internalLinkTargets: string[];
  /**
   * Curated allow-list of real UK property-compliance source URLs the
   * LLM may cite in the article draft's `sources` field. Populated
   * autonomously by briefGenerator.ts from
   * src/pipeline/externalSourcePool.ts based on the target keyword.
   * The prompt (promptBuilder.ts) treats this as the complete allowed
   * citation set: the LLM MUST cite >=2 of these URLs and MUST NOT
   * invent others. Distinct from referenceSources (below), which
   * carries the organisation's own prior content for expansion.
   */
  trustedSources?: { title: string; url: string }[];
  wordCountTarget: number;
  createdAt: string;
  contentType?: ContentType;
  /** Content you already wrote elsewhere (e.g. LinkedIn), pasted in as source material to expand on. */
  referenceSources?: ReferenceSource[];
}

export interface KeyTakeaway {
  point: string;
  detail: string;
}

export interface ArticleSection {
  heading: string;
  content: string;
  proTip?: string;
}

export interface SourceRef {
  title: string;
  url: string;
}

export interface InternalLink {
  anchor: string;
  url: string;
}

/**
 * A REQUEST for an image, authored by the LLM/mock -- not the image
 * itself. Deliberately has no altText: the model can say what it wants a
 * photo of (`query`), but it cannot know what a real stock photo actually
 * shows, so writing the alt text has to happen after a real photo is
 * resolved (see ResolvedImage below), not before. `placement` is
 * currently just an organizational label (both slots render together at
 * the same point in the article, after "related reading"); it isn't a
 * layout instruction that renderer.ts acts on.
 */
export interface ImageRef {
  /** Search terms for a real stock-photo API, e.g. "damp wall UK home interior". Never shown to readers. */
  query: string;
  placement: string;
}

/**
 * A real photo actually found and downloaded for one ImageRef, or the
 * absence of one -- see src/images/resolveImages.ts. Deliberately never
 * fabricated or substituted with a placeholder graphic: if no provider is
 * configured or no good match was found, the corresponding ImageRef
 * simply produces no ResolvedImage, and the article renders with one
 * fewer image rather than a mislabeled or broken one.
 */
export interface ResolvedImage {
  /** Site-root-relative path, e.g. "/images/article_abc123/0.jpg" -- resolves against whatever domain serves the page. */
  url: string;
  /** Honest description of what the photo actually shows -- from the provider's own caption/tags, not the original search query. */
  altText: string;
  placement: string;
  provider: "pexels" | "pixabay" | "unsplash";
  photographer?: string;
  /** Unsplash only: link to the photographer's Unsplash profile -- Unsplash's API Terms require attributing the photographer's profile and unsplash.com separately, unlike Pexels/Pixabay. Absent for those two. */
  photographerUrl?: string;
  /** Credits/links back to the source page -- optional goodwill for Pexels/Pixabay, but a required attribution link for Unsplash (see src/images/unsplashProvider.ts). */
  sourceUrl?: string;
}

/**
 * The structured JSON contract the LLM (mock or real) must produce.
 * Everything downstream — rendering, QA — validates against this shape,
 * not against free-form markdown. This is what makes quality enforceable
 * instead of hopeful.
 */
export interface ArticleDraft {
  title: string; // the on-page H1
  /**
   * The SEO <title> tag / SERP display title. Deliberately separate from
   * `title` (the H1) -- best practice is these two often differ slightly
   * (title tag optimized for SERP length/CTR, H1 optimized for the reader
   * once they land). Optional for backward compatibility with articles
   * generated before this field existed; renderers fall back to `title`.
   */
  titleTag?: string;
  bluf: string; // 2-3 sentence answer-first opening
  threeThings: string[]; // "Three things to know" bullets
  keyTakeaways: KeyTakeaway[];
  sections: ArticleSection[];
  productTieIn: ArticleSection;
  sources: SourceRef[];
  internalLinks: InternalLink[];
  images: ImageRef[];
  /**
   * A real, verbatim excerpt pulled from user-supplied reference material
   * (see ReferenceSource) -- optional, and mock-mode-specific in practice.
   * A real LLM provider reads reference material and synthesizes it
   * directly into the prose it writes (see promptBuilder.ts's
   * referenceSourcesBlock), which is the genuinely better outcome. The
   * mock provider can't do that -- it has no comprehension of the pasted
   * text -- so it used to just drop the content on the floor entirely
   * after asking the user to paste an entire article and its URL. A user
   * called that out directly: real input, zero effect, worse than not
   * asking. Quoting a real sentence or two verbatim is the honest middle
   * ground: not synthesis, but not nothing either, and never invented.
   */
  referenceExcerpt?: { quote: string; sourceTitle: string; sourceUrl?: string };
}

export type ArticleStatus =
  | "draft"
  | "qa_passed"
  | "qa_failed"
  | "approved"
  | "published";

export interface QACheck {
  name: string;
  passed: boolean;
  detail: string;
  /**
   * true (default) = failing this check fails the article.
   * false = tracked and shown, but doesn't block (used for checks that
   * depend on an integration this prototype doesn't have wired up yet,
   * e.g. a third-party plagiarism API — see qa.ts).
   */
  blocking?: boolean;
}

export interface QAReport {
  passed: boolean;
  checks: QACheck[];
  wordCount: number;
  internalLinkCount: number;
  externalLinkCount: number;
  imageCount: number;
}

export interface Article {
  id: string;
  orgId: string;
  briefId: string;
  draft: ArticleDraft;
  /** When the live wording last changed in a way a reader would notice (ISO date). Drives dateModified and the sitemap's lastmod; absent means "never revised", so createdAt is used. */
  updatedAt?: string;
  renderedMarkdown: string;
  jsonLd: string;
  status: ArticleStatus;
  qaReport?: QAReport;
  createdAt: string;
  /** References an id in org.authors. Unset if the org has no authors configured yet -- byline is simply omitted, never fabricated. */
  authorId?: string;
  /** Real photos actually resolved for draft.images -- see src/images/resolveImages.ts. May be shorter than draft.images (a query with no configured provider or no good match just doesn't appear here). Baked into renderedMarkdown already; kept here too for attribution display and so buildSite.ts knows which local media files to copy. */
  resolvedImages?: ResolvedImage[];
  /**
   * provider.name from getConfiguredProvider() at generation time --
   * "mock" | "anthropic" | "openai". Exists so the dashboard and QA
   * report can flag mock-generated articles explicitly rather than
   * letting them look indistinguishable from real content. A user
   * approved and published a mock-generated article without realizing
   * it, then rightly flagged the result as reading like "a poor AI
   * attempt at reporting basic source data" -- because that's what it
   * was: mock mode exists to exercise the pipeline for free, not to
   * write. Optional for articles generated before this field existed.
   */
  generatedBy?: string;
}

export type BacklinkStatus = "pending_review" | "approved" | "rejected";

/**
 * Phase 5. Note there is deliberately no status value or code path that
 * lets a candidate skip "pending_review" — insertion (see
 * backlinks/backlinkExchange.ts) only ever reads from "approved".
 */
export interface BacklinkCandidate {
  id: string;
  fromOrgId: string;
  toOrgId: string;
  articleId: string;
  anchorText: string;
  targetUrl: string;
  status: BacklinkStatus;
  reviewerNotes?: string;
  createdAt: string;
  reviewedAt?: string;
}

export interface TechnicalAuditIssue {
  check: string;
  passed: boolean;
  detail: string;
}

export interface TechnicalAuditReport {
  domain: string;
  fetchedAt: string;
  responseTimeMs: number;
  issues: TechnicalAuditIssue[];
}

export interface GeoAuditResult {
  provider: string;
  prompt: string;
  brandMentioned: boolean;
  excerpt: string;
}

export interface GeoAuditReport {
  orgId: string;
  runAt: string;
  results: GeoAuditResult[];
  citationRate: number; // fraction of prompts where brand was mentioned
}

/**
 * A real, live result from Google's URL Inspection API -- the same data
 * Search Console's own "Inspect URL" tool shows. Every field here comes
 * straight from Google's index; nothing is inferred client-side except
 * `indexed`, a convenience boolean derived from `verdict`/`coverageState`.
 */
export interface IndexingStatusResult {
  pageUrl: string;
  verdict: string; // "PASS" | "PARTIAL" | "FAIL" | "NEUTRAL" (Google's own inspection verdict)
  coverageState: string; // e.g. "Submitted and indexed", "Discovered - currently not indexed"
  indexed: boolean;
  lastCrawlTime?: string;
  robotsTxtState: string;
  pageFetchState: string;
  googleCanonical?: string;
  userCanonical?: string;
  checkedAt: string;
}

/** One row of real Search Analytics data for a single page, over whatever date range was requested. */
export interface SearchPerformanceRow {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}
