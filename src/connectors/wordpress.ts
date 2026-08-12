import { Article, OrgProfile } from "../types";
import { CmsConnector, PublishCredentials, PublishResult } from "./types";

/**
 * Phase 2. This one is a real implementation (WordPress's REST API is
 * simple enough that stubbing it added no value) — POSTs to
 * /wp-json/wp/v2/posts using an Application Password. It has not been run
 * against a live WordPress site in this session; treat it as
 * "implemented, untested" until you point it at a real site.
 */
export class WordPressConnector implements CmsConnector {
  cmsType = "wordpress";

  async publish(article: Article, org: OrgProfile, credentials: PublishCredentials): Promise<PublishResult> {
    const { wpUrl, wpUser, wpAppPassword } = credentials;
    if (!wpUrl || !wpUser || !wpAppPassword) {
      return {
        ok: false,
        detail:
          "Missing credentials. WordPress publishing needs: wpUrl (e.g. https://site.com), wpUser, wpAppPassword (an Application Password, not the account password).",
      };
    }

    const auth = Buffer.from(`${wpUser}:${wpAppPassword}`).toString("base64");
    const endpoint = `${wpUrl.replace(/\/$/, "")}/wp-json/wp/v2/posts`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        title: article.draft.title,
        content: markdownToBasicHtml(article.renderedMarkdown),
        status: "draft", // never auto-publish live; leaves a human the final step
      }),
    });

    if (!res.ok) {
      return { ok: false, detail: `WordPress API error ${res.status}: ${await res.text()}` };
    }
    const data = (await res.json()) as { link?: string; id?: number };
    return {
      ok: true,
      liveUrl: data.link,
      detail: `Created as a WordPress draft (post id ${data.id}). Deliberately not auto-published — review and hit Publish in WP admin.`,
    };
  }
}

// Minimal markdown->HTML so this connector has no extra dependency. Not a
// full renderer — swap for a real markdown lib (e.g. marked) if the output
// needs to look good in the WordPress editor.
function markdownToBasicHtml(md: string): string {
  return md
    .split("\n")
    .map((line) => {
      if (line.startsWith("### ")) return `<h3>${line.slice(4)}</h3>`;
      if (line.startsWith("## ")) return `<h2>${line.slice(3)}</h2>`;
      if (line.startsWith("# ")) return `<h1>${line.slice(2)}</h1>`;
      if (line.trim() === "") return "";
      return `<p>${line}</p>`;
    })
    .join("\n");
}
