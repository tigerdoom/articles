import * as cheerio from "cheerio";

/**
 * Fetches a URL server-side and extracts its main readable text, so a user
 * can paste a link instead of manually copy-pasting an article's full text
 * into the "Add source material" box.
 *
 * This is deliberately NOT a general-purpose scraper. `ReferenceSource`
 * (see types.ts) exists specifically for content the ORG ALREADY OWNS --
 * their own site, their own already-published writing -- fed to the LLM as
 * real material to expand on. The README already documents exactly why
 * automated fetching was never wired up for the flagship "expand a
 * LinkedIn article" use case: LinkedIn's terms explicitly prohibit pulling
 * content by any method outside their approved (business-application-gated)
 * API, regardless of who holds the copyright on the content itself --
 * that's what makes it "scraping" rather than "reading," and it's true
 * even for your own post. Manual copy-paste sidesteps that because a human
 * reading a page and typing/pasting what they see isn't automated access.
 *
 * So: this fetches freely for anywhere NOT on the blocklist below (most
 * usefully, the org's own domain -- exactly the case a user asked for,
 * "paste a source from the internet without pasting the content"), and
 * refuses with a clear explanation for platforms known to prohibit
 * automated access, directing back to manual paste for those specifically
 * rather than failing silently or, worse, fetching anyway.
 */
const TOS_RESTRICTED_DOMAINS = [
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "threads.net",
];

export class UrlFetchBlockedError extends Error {
  constructor(hostname: string) {
    super(
      `${hostname} prohibits automated fetching in its own terms of service (this is true even for your own posts there) -- ` +
        `paste the text directly into "Reference content" instead, same as the dashboard's existing manual path. ` +
        `See README's "Repurposing content you already wrote" section for the full reasoning.`
    );
  }
}

export interface FetchedReference {
  title: string;
  content: string;
}

export async function fetchReferenceFromUrl(url: string): Promise<FetchedReference> {
  const parsed = new URL(url);
  const hostname = parsed.hostname.replace(/^www\./, "");

  if (TOS_RESTRICTED_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
    throw new UrlFetchBlockedError(hostname);
  }

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`Could not fetch ${url}: HTTP ${res.status}`);
  }
  const html = await res.text();
  const $ = cheerio.load(html);

  $("script, style, nav, header, footer, aside, noscript").remove();

  const title =
    $('meta[property="og:title"]').attr("content")?.trim() ||
    $("title").first().text().trim() ||
    hostname;

  // Prefer a real <article>/<main> if the page has one -- much less nav/
  // sidebar noise than the full <body> -- fall back to body text otherwise.
  const scope = $("article").length ? $("article") : $("main").length ? $("main") : $("body");
  const content = scope
    .text()
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 10000);

  if (!content) {
    throw new Error(`Fetched ${url} but found no readable text content on the page.`);
  }

  return { title, content };
}
