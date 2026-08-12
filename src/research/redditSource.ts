/**
 * Real-question sourcing from Reddit, via Reddit's official OAuth2 Data
 * API. Never scraped, and deliberately not Quora -- Quora has no public
 * API and its terms of service prohibit scraping, which would sit badly
 * against everything else this build stands for (independence, sourced
 * claims, the trademark/compliance notice on every article). Reddit's
 * path is the legitimate one: a free "script" app, OAuth2
 * client_credentials grant, official endpoints.
 *
 * READ BEFORE ENABLING: as of Reddit's June 2026 "Responsible Builder
 * Policy," explicit approval is required before accessing data at all,
 * and *commercial* use -- which this almost certainly is, since the
 * output feeds a business's content pipeline -- requires a separate paid
 * agreement ($0.24 per 1,000 calls as of writing) with manual approval
 * that Reddit says typically takes 2-4 weeks. The free, unapproved tier
 * is scoped to personal/non-commercial use. This module is built and
 * ready, but don't set REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET and start
 * pulling real search volume until you've checked your actual use
 * qualifies under Reddit's current terms (reddit.com/wiki/api, and the
 * terms linked from reddit.com/prefs/apps). This isn't legal advice --
 * when in doubt, ask Reddit directly before relying on this at volume.
 */

export interface RedditQuestion {
  question: string;
  url: string;
  subreddit: string;
  score: number;
  numComments: number;
}

export interface SearchRedditOptions {
  /** Restrict the search to one subreddit, e.g. "HousingUK". Searches all of Reddit if omitted. */
  subreddit?: string;
  /** How many candidate posts to fetch before filtering down to question-shaped titles. Capped at 100 (Reddit's own per-request max). */
  limit?: number;
}

const USER_AGENT = process.env.REDDIT_USER_AGENT || "tricitylabs-content-research/1.0 (by /u/tricitylabs)";

interface TokenCache {
  token: string;
  expiresAt: number;
}
let cachedToken: TokenCache | null = null;

function requireCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.REDDIT_CLIENT_ID;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET are not set. Create a free \"script\" app at https://www.reddit.com/prefs/apps to get these -- see README \"Reddit-sourced questions\" for the full setup, including a commercial-use caveat worth reading before enabling this at any real volume."
    );
  }
  return { clientId, clientSecret };
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token;
  }
  const { clientId, clientSecret } = requireCredentials();

  const res = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "user-agent": USER_AGENT,
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    throw new Error(`Reddit auth failed (${res.status}): ${await res.text()}`);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  // Refresh a minute early rather than exactly on expiry.
  cachedToken = { token: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
  return cachedToken.token;
}

const QUESTION_STARTERS = /^(how|what|why|when|is|are|can|does|do|should|which|where|will|who)\b/i;

export function looksLikeQuestion(title: string): boolean {
  const t = title.trim();
  return t.endsWith("?") || QUESTION_STARTERS.test(t);
}

interface RedditPostData {
  title: string;
  permalink: string;
  subreddit: string;
  score: number;
  num_comments: number;
}

interface RedditListing {
  data: { children: { data: RedditPostData }[] };
}

/**
 * Searches Reddit for real posts matching a keyword, filters to
 * question-shaped titles, and returns them ranked by score (a rough proxy
 * for "real people actually cared about this"). Every result is a live,
 * openable thread URL -- nothing here is invented, matching the same
 * "real, cited, non-fabricated" rule the rest of the pipeline enforces
 * for sources.
 */
export async function searchRedditQuestions(
  keyword: string,
  opts: SearchRedditOptions = {}
): Promise<RedditQuestion[]> {
  const token = await getAccessToken();
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const base = opts.subreddit
    ? `https://oauth.reddit.com/r/${encodeURIComponent(opts.subreddit)}/search`
    : `https://oauth.reddit.com/search`;
  const params = new URLSearchParams({
    q: keyword,
    sort: "relevance",
    limit: String(limit),
    restrict_sr: opts.subreddit ? "true" : "false",
    type: "link",
  });

  const res = await fetch(`${base}?${params.toString()}`, {
    headers: {
      authorization: `Bearer ${token}`,
      "user-agent": USER_AGENT,
    },
  });

  if (!res.ok) {
    throw new Error(`Reddit search failed (${res.status}): ${await res.text()}`);
  }

  const listing = (await res.json()) as RedditListing;

  return listing.data.children
    .map((c) => c.data)
    .filter((post) => looksLikeQuestion(post.title))
    .map(
      (post): RedditQuestion => ({
        question: post.title,
        url: `https://reddit.com${post.permalink}`,
        subreddit: post.subreddit,
        score: post.score,
        numComments: post.num_comments,
      })
    )
    .sort((a, b) => b.score - a.score);
}
