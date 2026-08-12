import { CommunityQuestion, ContentBrief, ContentType, OrgProfile, ReferenceSource } from "../types";
import { newId, saveBrief } from "../store";

/**
 * Optional overrides for feeding in what you found on a higher-ranking
 * competitor page, instead of letting the pipeline invent its own
 * title/H1/keyword set/format from the target keyword alone.
 */
export interface BriefOptions {
  /** Extra keywords found actually ranking (merged ahead of the auto-derived ones, deduped). */
  additionalKeywords?: string[];
  titleTag?: string;
  h1Heading?: string;
  contentType?: ContentType;
  /** Real questions sourced from Reddit -- see src/research/redditSource.ts. Fetching is async and stays outside this function; pass already-fetched results in. */
  communityQuestions?: CommunityQuestion[];
  /** Content already written elsewhere (e.g. a LinkedIn article) to expand into a fuller site piece. */
  referenceSources?: ReferenceSource[];
}

/**
 * Phase 1, step 2: turn one target keyword into a content brief.
 *
 * Real BLG does competitor/SERP analysis here to pick keywords for you.
 * That's an external data dependency (Ahrefs/Semrush-class API) this
 * prototype doesn't have — so keyword selection is a human input for now
 * (see cli.ts `brief` command). What this module does own: secondary
 * keyword expansion, internal-link targeting from the org's own crawled
 * pages, and setting the word-count target from the BLG benchmark
 * (~2,200-2,600 words, see BLG_Build_Spec.docx Section 4.2). `options`
 * lets a human override or extend any of the auto-derived parts with real
 * SERP research (a competitor's actual title tag, H1, or content format).
 */
export function generateBrief(org: OrgProfile, targetKeyword: string, options: BriefOptions = {}): ContentBrief {
  const derivedKeywords = deriveSecondaryKeywords(targetKeyword, org);
  const secondaryKeywords = options.additionalKeywords?.length
    ? Array.from(new Set([...options.additionalKeywords, ...derivedKeywords])).slice(0, 8)
    : derivedKeywords;

  const brief: ContentBrief = {
    id: newId("brief"),
    orgId: org.id,
    targetKeyword,
    secondaryKeywords,
    internalLinkTargets: org.internalPages.slice(0, 6),
    wordCountTarget: 2400,
    createdAt: new Date().toISOString(),
    titleTag: options.titleTag,
    h1Heading: options.h1Heading,
    contentType: options.contentType || "guide",
    communityQuestions: options.communityQuestions,
    referenceSources: options.referenceSources,
  };

  return saveBrief(brief);
}

function deriveSecondaryKeywords(keyword: string, org: OrgProfile): string[] {
  const base = keyword.split(/\s+/).filter(Boolean);
  const variants = [
    `${keyword} guide`,
    `${keyword} checklist`,
    `${keyword} for ${org.industry}`,
    `how to evaluate ${keyword}`,
    `${keyword} best practices`,
  ];
  return Array.from(new Set([...variants])).slice(0, 5);
}
