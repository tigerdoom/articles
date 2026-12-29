/**
 * Hand-curated brand assets for the public article site -- same rationale
 * as methodologyContent.ts and legalNotice.ts: this is real, specific
 * content about one real company, not something safe to template-generate
 * per org. NAV_LINKS mirrors tricitylabs.com's own top-level navigation
 * (fetched 2026-08-14) so the articles subdomain reads as the same site,
 * not a disconnected microsite. Keyed loosely by domain rather than
 * hardcoded everywhere so a second org's site build doesn't silently
 * inherit Tricity Labs' logo/nav if this ever needs to serve more than
 * one org.
 */
export interface SiteNavLink {
  label: string;
  url: string;
  /** Renders as a filled button (like the real site's "Contact") instead of a plain text link. */
  isCta?: boolean;
}

export interface SiteBrand {
  /**
   * Either a filename under site/images/ that buildSite.ts copies the logo
   * asset to (the historical behavior), or a full "https://..." URL, in
   * which case buildSite.ts leaves it alone and render.ts links to it
   * directly instead. See the logoSrc value below for why this is
   * currently a hotlink rather than a local copy.
   */
  logoSrc: string;
  logoWidth: number;
  logoHeight: number;
  navLinks: SiteNavLink[];
}

const TRICITY_LABS_BRAND: SiteBrand = {
  // Swapped 2026-09-11 to the real site's current "VERITY / by
  // TRICITYLABS" logo, per the user's explicit go-ahead after a fuller
  // homepage-parity pass. This is a hotlink to tricitylabs.com's own
  // hosted asset (confirmed live and loading via the browser tool: 220x92,
  // a real pre-generated rendition, not an arbitrary resize -- 460px and
  // 920px variants of the same asset both 404, so this exact URL is the
  // one that actually works), not a locally-copied file -- this session's
  // sandbox currently can't download and save binary files (a Windows
  // update from Sept 8 is blocking bash entirely), so self-hosting a real
  // copy isn't possible right now. This is genuinely their own logo on
  // their own domain, already public -- but it does mean this page now
  // depends on tricitylabs.com staying up and not moving/renaming this
  // file. Should be swapped for a locally-hosted copy (via logoFile, the
  // old mechanism, still supported below) once bash access is back or the
  // user provides the source file directly -- flagged to the user, not
  // silently left as a permanent hotlink.
  logoSrc: "https://www.tricitylabs.com/images/220/27853758/tricity1200BY-b2P141pDKHVBtxzMZq-3sQ.png",
  logoWidth: 220,
  logoHeight: 92,
  // Replaced 2026-09-10: the real site went through a bigger revamp than
  // just adding "Funding" -- it now leads with the Verity product brand,
  // and the nav itself changed shape entirely (Housing Associations,
  // Contractors, and News are gone; ROI, Mobile, Contact, and Privacy are
  // new). Hrefs below were read directly off the live nav's actual href
  // attributes (via the browser tool), not guessed from label text --
  // notably ROI's real path is "/RoI" (mixed case) and Verity's field-ops
  // product lives at "/verity-field-connect", neither of which is
  // predictable from the "ROI" / "Mobile" label alone. Per the user's
  // explicit choice this pass: nav mirrors the real site exactly
  // (including the "Contact" and "Privacy" items, which read oddly on an
  // article-only subdomain but keep this feeling like the same site
  // rather than a stripped-down one); the logo/wordmark and the hero
  // section on tricitylabs.com's homepage were both explicitly left alone
  // this round. Methodology is added on top since it's a real page unique
  // to this subdomain with nothing to mirror.
  // "Mobile" removed 2026-09-11 at the user's explicit request -- it's
  // still present on the live tricitylabs.com nav as of this pass (worth
  // noting since it means this deliberately no longer mirrors the real nav
  // item-for-item), but the user called it "no longer relevant" here, and
  // that's their call to make about their own site's content, not
  // something to hold to strict parity against a live re-check.
  navLinks: [
    { label: "Home", url: "https://tricitylabs.com/" },
    { label: "ROI", url: "https://tricitylabs.com/RoI" },
    { label: "Funding", url: "https://tricitylabs.com/funding" },
    { label: "Verity", url: "https://tricitylabs.com/verity" },
    { label: "FAQ", url: "https://tricitylabs.com/faq" },
    { label: "Contact", url: "https://tricitylabs.com/contact", isCta: true },
    { label: "Privacy", url: "https://tricitylabs.com/privacy" },
  ],
};

/** Falls back to a text-only wordmark (no logo image, no extra nav) for any org that isn't Tricity Labs. */
export function getSiteBrand(domain: string): SiteBrand | undefined {
  return domain === "tricitylabs.com" || domain === "articles.tricitylabs.com" ? TRICITY_LABS_BRAND : undefined;
}
