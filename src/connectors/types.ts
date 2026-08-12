import { Article, OrgProfile } from "../types";

export interface PublishResult {
  ok: boolean;
  liveUrl?: string;
  detail: string;
}

export interface PublishCredentials {
  [key: string]: string | undefined;
}

/**
 * Phase 2 contract. Every connector implements this and nothing else;
 * publisher.ts routes to the right one based on org.cmsType. All of the
 * concrete connectors below are stubs — they validate inputs and return a
 * clear "not implemented" result rather than pretending to succeed, so a
 * CLI run never silently reports a fake publish.
 */
export interface CmsConnector {
  cmsType: string;
  publish(article: Article, org: OrgProfile, credentials: PublishCredentials): Promise<PublishResult>;
}
