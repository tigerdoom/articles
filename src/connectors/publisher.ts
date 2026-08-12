import { Article, OrgProfile } from "../types";
import { CmsConnector, PublishCredentials, PublishResult } from "./types";
import { WordPressConnector } from "./wordpress";
import { GenericApiConnector } from "./genericApi";

const NOT_IMPLEMENTED = new Set(["shopify", "webflow", "wix"]);

/**
 * Phase 2 router. An article can only reach this step if its status is
 * "approved" (see cli.ts `approve`) — publish() refuses draft/qa_failed
 * articles outright, which is the code-level equivalent of "no
 * auto-publish without a human sign-off."
 */
export async function publishArticle(
  article: Article,
  org: OrgProfile,
  credentials: PublishCredentials
): Promise<PublishResult> {
  if (article.status !== "approved") {
    return {
      ok: false,
      detail: `Refusing to publish: article status is "${article.status}", not "approved". Run the approve step first.`,
    };
  }

  if (NOT_IMPLEMENTED.has(org.cmsType)) {
    return {
      ok: false,
      detail: `${org.cmsType} connector is scaffolded but not implemented yet (Phase 2 roadmap item). Use "generic_api" or "wordpress" for now.`,
    };
  }

  const connector: CmsConnector =
    org.cmsType === "wordpress" ? new WordPressConnector() : new GenericApiConnector();

  return connector.publish(article, org, credentials);
}
