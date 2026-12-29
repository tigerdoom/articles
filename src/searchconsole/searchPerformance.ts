import { SearchPerformanceRow } from "../types";
import { getAuthorizedClient, getSearchConsoleSiteUrl } from "./searchConsoleClient";

interface SearchAnalyticsApiResponse {
  rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Real Search Analytics data -- actual clicks/impressions/average position
 * per page, straight from Google's own numbers over the requested window.
 * This is the strongest evidence available that an article is genuinely
 * being "picked up": being indexed (see indexingStatus.ts) is necessary
 * but not sufficient -- a page can be indexed and still get zero
 * impressions. Non-zero clicks/impressions here are Google confirming real
 * searchers actually saw or clicked the page; an empty `rows` array is a
 * real zero, not a fabricated placeholder or a sign something's broken.
 *
 * Per-page, not aggregated -- so this can be matched back to individual
 * articles by URL, same granularity indexingStatus.ts works at.
 */
export async function getSearchPerformance(days = 28): Promise<SearchPerformanceRow[]> {
  const siteUrl = getSearchConsoleSiteUrl();
  const client = await getAuthorizedClient();

  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - days * 24 * 60 * 60 * 1000);

  const res = await client.request<SearchAnalyticsApiResponse>({
    url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    method: "POST",
    data: {
      startDate: isoDate(startDate),
      endDate: isoDate(endDate),
      dimensions: ["page"],
      rowLimit: 500,
    },
  });

  return (res.data.rows ?? [])
    .map(
      (row: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }): SearchPerformanceRow => ({
        page: row.keys[0],
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr,
        position: row.position,
      })
    )
    .sort((a: SearchPerformanceRow, b: SearchPerformanceRow) => b.clicks - a.clicks || b.impressions - a.impressions);
}
