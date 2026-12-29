import { IndexingStatusResult } from "../types";
import { getAuthorizedClient, getSearchConsoleSiteUrl } from "./searchConsoleClient";

const INSPECT_URL = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";

interface InspectApiResponse {
  inspectionResult?: {
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      robotsTxtState?: string;
      pageFetchState?: string;
      lastCrawlTime?: string;
      googleCanonical?: string;
      userCanonical?: string;
    };
  };
}

/**
 * A real, live call to Google's URL Inspection API -- the exact same tool
 * Search Console's own UI runs when you paste a URL into its "Inspect URL"
 * box. This is the authoritative answer to "has Google actually picked
 * this up": verdict/coverageState come straight from Google's index, never
 * inferred from the page's own markup (that's technicalAudit.ts's job --
 * confirming a page is *indexable*, not that it *has been indexed*).
 *
 * Throws on any auth/network/quota failure rather than returning a
 * quietly-empty or "not indexed" result -- same reasoning as
 * searchConsoleClient.ts's getSearchConsoleAuth: a setup or quota problem
 * must never be misread as Google genuinely saying no.
 */
export async function checkIndexingStatus(pageUrl: string): Promise<IndexingStatusResult> {
  const siteUrl = getSearchConsoleSiteUrl();
  const client = await getAuthorizedClient();

  const res = await client.request<InspectApiResponse>({
    url: INSPECT_URL,
    method: "POST",
    data: { inspectionUrl: pageUrl, siteUrl },
  });

  const result = res.data.inspectionResult?.indexStatusResult;
  if (!result) {
    throw new Error(`URL Inspection API returned no indexStatusResult for ${pageUrl} -- unexpected response shape: ${JSON.stringify(res.data)}`);
  }

  return {
    pageUrl,
    verdict: result.verdict ?? "UNKNOWN",
    coverageState: result.coverageState ?? "Unknown",
    // PASS + a coverageState containing "indexed" (not "not indexed") is
    // Google's real "yes, this URL is in the index" signal. Checked as a
    // substring specifically because "Submitted and indexed" contains
    // "indexed" while "Discovered - currently not indexed" also contains
    // it -- the verdict check on its own already rules the latter out
    // (its verdict is never PASS), so this isn't relying on the substring
    // match alone.
    indexed: result.verdict === "PASS" && (result.coverageState ?? "").toLowerCase().includes("indexed"),
    lastCrawlTime: result.lastCrawlTime,
    robotsTxtState: result.robotsTxtState ?? "UNKNOWN",
    pageFetchState: result.pageFetchState ?? "UNKNOWN",
    googleCanonical: result.googleCanonical,
    userCanonical: result.userCanonical,
    checkedAt: new Date().toISOString(),
  };
}
