import * as fs from "node:fs";
import { GoogleAuth } from "google-auth-library";

/**
 * Real Google Search Console access -- the only source of truth in this
 * codebase for "has Google actually picked this up" (see indexingStatus.ts
 * / searchPerformance.ts).
 *
 * Two supported auth paths, both a one-time manual setup this assistant
 * can't do on the user's behalf (creating cloud accounts/service accounts,
 * or logging a browser into someone's Google account, are both outside
 * what an assistant can do for someone) -- see README's "Search Console
 * setup" section for the exact steps for each:
 *
 * 1. GOOGLE_SEARCH_CONSOLE_KEY_FILE set -- a service-account JSON key,
 *    used explicitly. Requires the org's Cloud project to allow service
 *    account key creation, which newer "secure by default" Cloud orgs
 *    increasingly block outright (confirmed hitting this directly: Google
 *    itself refuses the key download in that case, not something this
 *    code can route around).
 * 2. GOOGLE_SEARCH_CONSOLE_KEY_FILE unset -- falls through to Application
 *    Default Credentials (ADC), populated by running
 *    `gcloud auth application-default login` once. This authenticates as
 *    the user's own Google account rather than a service account -- no
 *    service account, no key file, and no org-policy key-creation block
 *    to hit, at the cost of the credential living under that person's own
 *    Google identity rather than a dedicated non-human one. Same
 *    "existing official CLI handles login" pattern already used for
 *    Vercel deploys elsewhere in this project (deploy.ps1), rather than
 *    this codebase rolling its own OAuth flow.
 *
 * Deliberately uses the lightweight `google-auth-library` package (just
 * the auth client, with its own authenticated `.request()` method, and
 * built-in ADC discovery) rather than the full `googleapis` meta-package,
 * which bundles a generated client for every Google API this project
 * doesn't use -- consistent with this codebase's existing preference for
 * plain `fetch`-style calls over heavy SDKs (see youtubeOembed.ts,
 * unsplashProvider.ts, geoMonitor.ts's realClaudeQuery).
 */

const SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly"];

export class SearchConsoleNotConfiguredError extends Error {}

/**
 * Throws a clearly-labeled, actionable error when setup isn't complete --
 * deliberately NOT the "degrade to empty/simulated" pattern used elsewhere
 * in this codebase (e.g. resolveImages.ts, geoMonitor's mockQuery) for an
 * unconfigured integration. Those degrade quietly because "no image" or
 * "no citation" are legitimate real answers whether or not the feature is
 * configured. "Is Google indexing this article" has no such safe default:
 * a silent false/empty result here would be indistinguishable from Google
 * genuinely saying no, which is exactly the kind of false negative this
 * whole feature exists to rule out.
 */
export function getSearchConsoleAuth(): GoogleAuth {
  const keyFile = process.env.GOOGLE_SEARCH_CONSOLE_KEY_FILE;
  if (keyFile && !fs.existsSync(keyFile)) {
    throw new SearchConsoleNotConfiguredError(
      `GOOGLE_SEARCH_CONSOLE_KEY_FILE points at "${keyFile}", but no file exists there. Check the path in .env.local.`
    );
  }
  // keyFile undefined here just means "use ADC instead" -- GoogleAuth's own
  // constructor treats that as "discover credentials the standard way"
  // (gcloud's application-default login file, GOOGLE_APPLICATION_CREDENTIALS,
  // or GCE metadata, checked in that order). A genuinely missing credential
  // surfaces as a real, specific error the first time a call is attempted
  // (see indexingStatus.ts/searchPerformance.ts) -- not from this function,
  // which only validates what it can actually check up front.
  return new GoogleAuth({ keyFile, scopes: SCOPES });
}

/**
 * Where an unconfigured/broken credential actually surfaces in practice --
 * getSearchConsoleAuth() above only rules out an explicitly-set-but-missing
 * key file; a genuinely absent credential (no key file AND no ADC login
 * done) only fails once google-auth-library actually tries to load one,
 * here. Re-thrown as SearchConsoleNotConfiguredError with both setup paths
 * spelled out, rather than surfacing google-auth-library's own generic
 * "Could not load the default credentials" message on its own.
 */
export async function getAuthorizedClient() {
  const auth = getSearchConsoleAuth();
  try {
    return await auth.getClient();
  } catch (e) {
    throw new SearchConsoleNotConfiguredError(
      `Couldn't load Google credentials (${(e as Error).message}). Either set GOOGLE_SEARCH_CONSOLE_KEY_FILE to a ` +
        'service-account JSON key, or run "gcloud auth application-default login --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/webmasters.readonly" ' +
        'once -- see README\'s "Search Console setup" section.'
    );
  }
}

/**
 * Must exactly match the property identifier Search Console itself uses --
 * a URL-prefix property ("https://articles.tricitylabs.com/", trailing
 * slash included) or a Domain property ("sc-domain:tricitylabs.com"). Both
 * are real, valid formats; which one applies depends on which type of
 * property was verified. Visible in Search Console's own property
 * selector dropdown, top-left of its dashboard.
 */
export function getSearchConsoleSiteUrl(): string {
  const siteUrl = process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL;
  if (!siteUrl) {
    throw new SearchConsoleNotConfiguredError(
      "GOOGLE_SEARCH_CONSOLE_SITE_URL is not set in .env.local -- use the exact property identifier shown in " +
        'Search Console\'s property selector (e.g. "https://articles.tricitylabs.com/" for a URL-prefix property, ' +
        'or "sc-domain:tricitylabs.com" for a Domain property).'
    );
  }
  return siteUrl;
}
