import PDFDocument from "pdfkit";
import { Article, KeyTakeaway, OrgProfile } from "../types";
import { slugify } from "../textSlug";
import { getSiteBrand } from "../site/brandConfig";

/**
 * Repurposes an approved article into a LinkedIn "document post" carousel --
 * a downloadable, square-page PDF, one slide per page, built from content
 * that's already real and already written (the article's own threeThings/
 * keyTakeaways -- see ArticleDraft). No new LLM call, no new spend, and no
 * new content invented for the carousel: every slide's words trace back to
 * something the article itself already says.
 *
 * Dashboard-only, like linkedinFormat.ts next to this file -- never touches
 * the public static site. Also like linkedinFormat.ts, this produces a
 * FILE for a human to upload themselves: LinkedIn's document/carousel post
 * type has no public-app posting API most developer accounts can get
 * (it needs Marketing Developer Platform partnership approval), and even if
 * it did, posting on someone's behalf needs their explicit go-ahead every
 * time, not something to automate quietly. So this builds the PDF; a person
 * still uploads it to LinkedIn's own "Create a post" > document option.
 *
 * 1080x1080 (square) -- LinkedIn's own recommended aspect ratio for
 * document/carousel posts, since it displays edge-to-edge on both mobile
 * and desktop feeds without cropping (unlike 16:9 landscape, which pillar-
 * or letter-boxes depending on viewport). Uses pdfkit, already a dependency
 * for methodologyPdf.ts, so no new package needed.
 */

const DEPLOYED_BASE_URL = "https://articles.tricitylabs.com";
const SLIDE = 1080;
const MARGIN = 96;
const CONTENT_WIDTH = SLIDE - MARGIN * 2;

const COLORS = {
  dark: "#0F172A",
  accent: "#3B82F6",
  accentDark: "#2563EB",
  cardBg: "#F8FAFC",
  muted: "#64748B",
  white: "#FFFFFF",
};

export interface CarouselResult {
  buffer: Buffer;
  slideCount: number;
  canonicalUrl: string;
}

/**
 * Real logo, fetched fresh (not cached/bundled) since brandConfig.ts's
 * logoSrc is currently a hotlink to tricitylabs.com's own hosted asset, not
 * a local file -- see that file's doc comment for why. Never blocks or
 * breaks the PDF if this fails (network hiccup, asset moved): the carousel
 * still builds, just with a text wordmark instead of the image mark on
 * slides that would have used it. Same "a decorative asset failing never
 * blocks the real deliverable" rule as resolveImages.ts.
 */
async function fetchLogoBuffer(url: string): Promise<Buffer | undefined> {
  if (!url.startsWith("http")) return undefined;
  try {
    const res = await fetch(url);
    if (!res.ok) return undefined;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return undefined;
  }
}

/**
 * Renders `text` as large as it can be while still fitting `maxHeight` --
 * shrinks in 2pt steps from startSize down to minSize. Carousel slides live
 * or die on big, confidently-sized text; a fixed font size either wastes
 * space on a short takeaway or overflows on a long one, and LinkedIn takeaway
 * text lengths vary a lot (see the real "point" values already in
 * KeyTakeaway data).
 */
function drawFittedText(
  doc: PDFKit.PDFDocument,
  text: string,
  opts: { x: number; y: number; width: number; maxHeight: number; startSize: number; minSize: number; font: string; color: string; align?: "left" | "center"; lineGap?: number }
): number {
  let size = opts.startSize;
  doc.font(opts.font);
  while (size > opts.minSize) {
    doc.fontSize(size);
    if (doc.heightOfString(text, { width: opts.width, lineGap: opts.lineGap ?? 0 }) <= opts.maxHeight) break;
    size -= 2;
  }
  doc.fontSize(size).fillColor(opts.color).text(text, opts.x, opts.y, { width: opts.width, align: opts.align ?? "left", lineGap: opts.lineGap ?? 0 });
  return size;
}

function addBackground(doc: PDFKit.PDFDocument, color: string): void {
  doc.rect(0, 0, SLIDE, SLIDE).fill(color);
}

/** Slide-number footer, e.g. "3 / 9" -- standard carousel convention so a reader mid-swipe knows how much is left. Omitted on the title slide. */
function addFooter(doc: PDFKit.PDFDocument, index: number, total: number, color: string): void {
  doc
    .font("Helvetica")
    .fontSize(18)
    .fillColor(color)
    .text(`${index} / ${total}`, MARGIN, SLIDE - MARGIN - 20, { width: CONTENT_WIDTH, align: "right" });
}

/**
 * Text wordmark, not the image logo -- used on colored (dark/accent)
 * backgrounds where the real logo's own colors are unknown (it's a hotlinked
 * external asset, see brandConfig.ts), so placing it there risks an
 * illegible or clashing result. Safer to fall back to a plain, guaranteed-
 * legible text lockup than guess at contrast.
 */
function addTextWordmark(doc: PDFKit.PDFDocument, orgName: string, color: string): void {
  doc
    .font("Helvetica-Bold")
    .fontSize(20)
    .fillColor(color)
    .text(orgName.toUpperCase(), MARGIN, SLIDE - MARGIN - 20, { width: CONTENT_WIDTH, align: "left", characterSpacing: 1.5 });
}

/** Real image logo -- only used on light backgrounds where legibility isn't a gamble. */
function addImageLogo(doc: PDFKit.PDFDocument, logoBuffer: Buffer): void {
  const width = 130;
  doc.image(logoBuffer, MARGIN, SLIDE - MARGIN - 54, { width });
}

function addTitleSlide(doc: PDFKit.PDFDocument, title: string, orgName: string): void {
  doc.addPage({ size: [SLIDE, SLIDE], margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  addBackground(doc, COLORS.dark);
  doc
    .font("Helvetica-Bold")
    .fontSize(16)
    .fillColor(COLORS.accent)
    .text("GUIDE", MARGIN, MARGIN, { characterSpacing: 2 });
  drawFittedText(doc, title, {
    x: MARGIN,
    y: MARGIN + 80,
    width: CONTENT_WIDTH,
    maxHeight: SLIDE - MARGIN * 2 - 160,
    startSize: 68,
    minSize: 34,
    font: "Helvetica-Bold",
    color: COLORS.white,
  });
  // A plain ASCII arrow, not U+2192 -- pdfkit's standard (non-embedded)
  // fonts only support WinAnsiEncoding, which has no arrow glyph at all;
  // using the real Unicode arrow silently rendered as garbage characters
  // when this was first tested, caught by actually reading the generated
  // PDF rather than trusting the code alone.
  doc
    .font("Helvetica")
    .fontSize(20)
    .fillColor(COLORS.accent)
    .text("Swipe for the highlights >>", MARGIN, SLIDE - MARGIN - 76, { width: CONTENT_WIDTH });
  addTextWordmark(doc, orgName, "#64748B");
}

function addThreeThingsSlide(doc: PDFKit.PDFDocument, threeThings: string[], index: number, total: number, logoBuffer: Buffer | undefined): void {
  doc.addPage({ size: [SLIDE, SLIDE], margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  addBackground(doc, COLORS.cardBg);
  doc.font("Helvetica-Bold").fontSize(44).fillColor(COLORS.dark).text("3 things to know", MARGIN, MARGIN);

  // Fixed 26pt used to leave most of a 1080px-tall slide empty below three
  // short bullets -- much smaller and flatter-looking than the title
  // slide's big fitted headline right before it. drawFittedText grows each
  // bullet to fill its row (up to 42pt) instead of a flat undersized size,
  // matching the boldness readers just saw on slide 1.
  let y = MARGIN + 130;
  const rowHeight = (SLIDE - y - MARGIN - 100) / Math.max(threeThings.length, 1);
  for (const point of threeThings) {
    const size = drawFittedText(doc, point, {
      x: MARGIN + 36,
      y,
      width: CONTENT_WIDTH - 36,
      maxHeight: rowHeight - 32,
      startSize: 42,
      minSize: 26,
      font: "Helvetica",
      color: COLORS.dark,
      lineGap: 2,
    });
    doc.circle(MARGIN + 10, y + size * 0.55, 6).fill(COLORS.accent);
    y += rowHeight;
  }

  addFooter(doc, index, total, COLORS.muted);
  if (logoBuffer) addImageLogo(doc, logoBuffer);
}

function addTakeawaySlide(doc: PDFKit.PDFDocument, takeaway: KeyTakeaway, index: number, total: number, logoBuffer: Buffer | undefined): void {
  doc.addPage({ size: [SLIDE, SLIDE], margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  addBackground(doc, COLORS.white);

  // Numbered badge -- a real running count of takeaways shown (not the
  // overall slide index, which also counts the title/three-things/CTA
  // slides) so it reads as "point 1 of N takeaways", a cleaner story for a
  // reader swiping through than a slide index that includes non-takeaway
  // slides.
  doc.circle(MARGIN + 32, MARGIN + 32, 32).fill(COLORS.accent);
  doc
    .font("Helvetica-Bold")
    .fontSize(28)
    .fillColor(COLORS.white)
    .text(String(index), MARGIN, MARGIN + 16, { width: 64, align: "center" });

  const headlineY = MARGIN + 100;
  const headlineSize = drawFittedText(doc, takeaway.point, {
    x: MARGIN,
    y: headlineY,
    width: CONTENT_WIDTH,
    maxHeight: 280,
    startSize: 44,
    minSize: 26,
    font: "Helvetica-Bold",
    color: COLORS.dark,
  });
  // Body starts a fixed gap below wherever the headline actually ended --
  // not a fixed y coordinate -- so a short headline ("EV growth is the
  // forcing function") doesn't leave a large, empty-looking gap before the
  // body text starts, and a long one still can't collide with it.
  doc.font("Helvetica-Bold").fontSize(headlineSize);
  const headlineHeight = doc.heightOfString(takeaway.point, { width: CONTENT_WIDTH });
  const detailY = headlineY + headlineHeight + 48;
  // Was a flat 24pt regardless of how much room was actually left on the
  // slide -- on a short headline that left most of a 1080px page blank
  // below noticeably small text, right after the title slide's much
  // bigger type. Fit it to whatever space remains above the footer/logo
  // instead, same approach as the headline just above it.
  const detailMaxHeight = Math.max(SLIDE - MARGIN - 150 - detailY, 120);
  drawFittedText(doc, takeaway.detail, {
    x: MARGIN,
    y: detailY,
    width: CONTENT_WIDTH,
    maxHeight: detailMaxHeight,
    startSize: 34,
    minSize: 24,
    font: "Helvetica",
    color: COLORS.muted,
    lineGap: 4,
  });

  addFooter(doc, index, total, COLORS.muted);
  if (logoBuffer) addImageLogo(doc, logoBuffer);
}

function addCtaSlide(doc: PDFKit.PDFDocument, title: string, canonicalUrl: string, orgName: string): void {
  doc.addPage({ size: [SLIDE, SLIDE], margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  addBackground(doc, COLORS.accent);

  doc.font("Helvetica-Bold").fontSize(44).fillColor(COLORS.white).text("Read the full guide", MARGIN, MARGIN + 60, { width: CONTENT_WIDTH });
  drawFittedText(doc, title, {
    x: MARGIN,
    y: MARGIN + 160,
    width: CONTENT_WIDTH,
    maxHeight: 220,
    startSize: 32,
    minSize: 20,
    font: "Helvetica",
    color: "#DBEAFE",
  });

  // A real, working clickable link inside the PDF itself -- inert once
  // LinkedIn flattens the carousel into swipeable images in-feed, but a
  // genuine bonus for anyone who downloads/opens the PDF file directly
  // (or if a viewer later clicks through from the post's separate "view
  // document" link). Never claimed as more than that.
  doc
    .font("Helvetica-Bold")
    .fontSize(26)
    .fillColor(COLORS.white)
    .text(canonicalUrl.replace("https://", ""), MARGIN, SLIDE - MARGIN - 90, { width: CONTENT_WIDTH, link: canonicalUrl, underline: true });

  addTextWordmark(doc, orgName, COLORS.white);
}

export async function buildLinkedInCarouselPdf(article: Article, org: OrgProfile): Promise<CarouselResult> {
  const slug = slugify(article.draft.title, 80) || article.id;
  const canonicalUrl = `${DEPLOYED_BASE_URL}/articles/${slug}`;
  const brand = getSiteBrand(org.domain);
  const logoBuffer = brand ? await fetchLogoBuffer(brand.logoSrc) : undefined;

  const doc = new PDFDocument({
    autoFirstPage: false,
    info: {
      Title: `${article.draft.title} — LinkedIn Carousel`,
      Author: org.name,
      Subject: article.draft.bluf,
    },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const totalSlides = 1 + (article.draft.threeThings.length ? 1 : 0) + article.draft.keyTakeaways.length + 1;
  let index = 0;

  index++;
  addTitleSlide(doc, article.draft.title, org.name);

  if (article.draft.threeThings.length) {
    index++;
    addThreeThingsSlide(doc, article.draft.threeThings, index, totalSlides, logoBuffer);
  }

  for (const takeaway of article.draft.keyTakeaways) {
    index++;
    addTakeawaySlide(doc, takeaway, index, totalSlides, logoBuffer);
  }

  index++;
  addCtaSlide(doc, article.draft.title, canonicalUrl, org.name);

  doc.end();
  const buffer = await done;
  return { buffer, slideCount: totalSlides, canonicalUrl };
}
