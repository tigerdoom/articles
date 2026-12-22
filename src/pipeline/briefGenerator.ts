import { ContentBrief, ContentType, OrgProfile, ReferenceSource } from "../types";
import { newId, saveBrief } from "../store";
import { buildInternalLinkTargets } from "./internalLinkSources";
import { pickTrustedSources } from "./externalSourcePool";

/**
 * Optional overrides/extensions for a brief beyond the target keyword
 * alone.
 */
export interface BriefOptions {
  /** Extra keywords found actually ranking (merged ahead of the auto-derived ones, deduped). */
  additionalKeywords?: string[];
  contentType?: ContentType;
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
 * lets a human extend the auto-derived keywords with real SERP research
 * (extra terms actually found ranking on a competitor page) or reference
 * material to expand on.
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
    internalLinkTargets: buildInternalLinkTargets(org),
    // Curated allow-list of real UK compliance source URLs the LLM may
    // cite in the `sources` field. The prompt treats this strictly: the
    // LLM MUST cite at least 2 URLs from this list (or from the human-
    // supplied referenceSources, if any), and MUST NOT invent other URLs.
    // See src/pipeline/externalSourcePool.ts for topic routing.
    trustedSources: pickTrustedSources(targetKeyword),
    wordCountTarget: 2400,
    createdAt: new Date().toISOString(),
    contentType: options.contentType || "guide",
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
