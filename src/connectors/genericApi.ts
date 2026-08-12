import { Article, OrgProfile } from "../types";
import { CmsConnector, PublishCredentials, PublishResult } from "./types";

/**
 * Phase 2. For headless/custom stacks — this is the path a Next.js +
 * Supabase site like blog.tricitylabs.com would use: POST the rendered
 * article + JSON-LD to a client-provided ingestion endpoint (e.g. a
 * Supabase Edge Function or a Next.js API route that inserts into the
 * blog's table). Real implementation, no live endpoint tested in this
 * session.
 */
export class GenericApiConnector implements CmsConnector {
  cmsType = "generic_api";

  async publish(article: Article, org: OrgProfile, credentials: PublishCredentials): Promise<PublishResult> {
    const { endpointUrl, apiKey } = credentials;
    if (!endpointUrl) {
      return {
        ok: false,
        detail:
          "Missing credentials. Generic API publishing needs: endpointUrl (a client-provided ingestion endpoint), and optionally apiKey.",
      };
    }

    const res = await fetch(endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        orgDomain: org.domain,
        title: article.draft.title,
        markdown: article.renderedMarkdown,
        jsonLd: article.jsonLd,
        status: "draft",
      }),
    });

    if (!res.ok) {
      return { ok: false, detail: `Generic API error ${res.status}: ${await res.text()}` };
    }
    return { ok: true, detail: "Posted to client ingestion endpoint as a draft record." };
  }
}
