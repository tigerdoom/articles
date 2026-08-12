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
 * A real question found being asked by real people, used as source
 * material rather than letting the LLM invent what people are asking.
 * `source` is deliberately a closed union of "reddit" only for now --
 * Quora has no public API and its terms of service prohibit scraping, so
 * it's intentionally not a supported source here. See README.
 */
export interface CommunityQuestion {
  question: string;
  url: string;
  source: "reddit";
}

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
  wordCountTarget: number;
  createdAt: string;
  /**
   * Optional SERP-research inputs -- what you found on a higher-ranking
   * competitor page. When set, these are used as explicit instructions
   * (real LLM) or direct substitutions (mock) rather than letting the
   * pipeline invent its own title/H1/format.
   */
  titleTag?: string;
  h1Heading?: string;
  contentType?: ContentType;
  /** Real questions sourced from Reddit (src/research/redditSource.ts), optional. */
  communityQuestions?: CommunityQuestion[];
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

export interface ImageRef {
  altText: string;
  placement: string;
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
  renderedMarkdown: string;
  jsonLd: string;
  status: ArticleStatus;
  qaReport?: QAReport;
  createdAt: string;
  /** References an id in org.authors. Unset if the org has no authors configured yet -- byline is simply omitted, never fabricated. */
  authorId?: string;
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
