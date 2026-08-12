import { TechnicalAuditIssue, TechnicalAuditReport } from "../types";

/**
 * Phase 3. Real, lightweight implementation — per the build spec, this
 * phase is "cheap to build, immediate client-visible value, low risk," so
 * unlike Phase 2/4/5 it's not just an interface. Checks are surface-level
 * (no headless browser, no Lighthouse) but genuinely fetch the live page.
 */
export async function runTechnicalAudit(url: string): Promise<TechnicalAuditReport> {
  const start = Date.now();
  const res = await fetch(url, { redirect: "follow" });
  const responseTimeMs = Date.now() - start;
  const html = await res.text();

  const domain = new URL(url).hostname;
  const issues: TechnicalAuditIssue[] = [];

  issues.push(check("Page responds with 2xx", res.ok, `status = ${res.status}`));
  issues.push(check("Has a <title> tag", /<title>[^<]{3,}<\/title>/i.test(html), "checked raw HTML for <title>"));
  issues.push(
    check(
      "Has a meta description",
      /<meta\s+name=["']description["']\s+content=["'][^"']{10,}["']/i.test(html),
      "checked for <meta name=\"description\">"
    )
  );
  issues.push(
    check("Has a viewport meta tag", /<meta[^>]+viewport/i.test(html), "checked for <meta name=\"viewport\">")
  );
  issues.push(check("Has at least one JSON-LD block", /application\/ld\+json/i.test(html), "checked for <script type=\"application/ld+json\">"));
  issues.push(await checkRobotsTxt(url));
  issues.push(await checkSitemap(url));
  issues.push(
    check(
      "Responds in under 2s",
      responseTimeMs < 2000,
      `measured ${responseTimeMs}ms (single request, cold — not a real performance benchmark)`
    )
  );

  return { domain, fetchedAt: new Date().toISOString(), responseTimeMs, issues };
}

function check(name: string, passed: boolean, detail: string): TechnicalAuditIssue {
  return { check: name, passed, detail };
}

async function checkRobotsTxt(url: string): Promise<TechnicalAuditIssue> {
  try {
    const robotsUrl = new URL("/robots.txt", url).toString();
    const res = await fetch(robotsUrl);
    return check("robots.txt exists", res.ok, `${robotsUrl} -> HTTP ${res.status}`);
  } catch (e) {
    return check("robots.txt exists", false, `fetch failed: ${(e as Error).message}`);
  }
}

async function checkSitemap(url: string): Promise<TechnicalAuditIssue> {
  try {
    const sitemapUrl = new URL("/sitemap.xml", url).toString();
    const res = await fetch(sitemapUrl);
    return check("sitemap.xml exists", res.ok, `${sitemapUrl} -> HTTP ${res.status}`);
  } catch (e) {
    return check("sitemap.xml exists", false, `fetch failed: ${(e as Error).message}`);
  }
}
