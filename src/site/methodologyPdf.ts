import PDFDocument from "pdfkit";
import { OrgProfile } from "../types";
import { COMPANY_LEGAL_NOTICE } from "../legalNotice";
import { METHODOLOGY_TITLE, METHODOLOGY_DESCRIPTION, METHODOLOGY_MARKDOWN } from "./methodologyContent";

/**
 * Renders the same methodology content as a downloadable, text-extractable
 * PDF one-pager -- companion to /methodology, not a replacement for it.
 * Per Google's own PDF-indexing behavior (crawled/indexed like HTML, but
 * ranks weaker than a real page since it can't carry internal links or
 * structured data): the HTML page stays the primary SEO asset, and this
 * PDF exists to be the thing a housing association or funder actually
 * downloads, keeps, and cites by filename in a board paper or funding
 * submission -- something a webpage URL doesn't lend itself to.
 *
 * Deliberately built with pdfkit (pure JS, no native/Chromium dependency)
 * rather than an HTML-to-PDF renderer, keeping this dependency-light like
 * the rest of the toolchain.
 *
 * Uses real, selectable text throughout (never a rasterized/image PDF) and
 * sets real document metadata -- both direct requirements from how
 * search engines actually index PDFs: no extractable text or no
 * Title/Author/Subject metadata means it either can't be indexed
 * meaningfully or shows up with a useless title in search results.
 */
export function buildMethodologyPdf(org: OrgProfile): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 64, bottom: 64, left: 64, right: 64 },
    // Required for switchToPage()/bufferedPageRange() below -- without
    // this, pdfkit flushes each page to the stream as soon as it's full,
    // and there's nothing left to go back and stamp a footer onto.
    bufferPages: true,
    info: {
      Title: `${METHODOLOGY_TITLE} — ${org.name}`,
      Author: org.name,
      Subject: METHODOLOGY_DESCRIPTION,
      Keywords: "retrofit measurement and verification, BS 40101, independent M&V, housing",
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  renderMarkdownToPdf(doc, METHODOLOGY_MARKDOWN);

  // Footer notice on every page -- the same trademark/registration line
  // required on every other public-facing asset (see legalNotice.ts).
  //
  // Gotcha this hit in testing: the footer text wraps to 2 lines at this
  // width, and drawing 2 lines starting near doc.page.height - 40 pushes
  // past pdfkit's internal "would this overflow the page?" check (which
  // compares against page.height - margins.bottom). That check doesn't
  // know this is a deliberately-positioned footer -- it just sees text
  // about to run off the page and silently starts a NEW page to continue
  // on, which is how a 2-page document turned into 4, with pages 3-4
  // being nothing but stray footer overflow. Zeroing the bottom margin
  // just for this call turns off that check for exactly the region the
  // footer is allowed to occupy, without affecting real content layout.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const originalBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .fontSize(8)
      .fillColor("#888888")
      .text(COMPANY_LEGAL_NOTICE, doc.page.margins.left, doc.page.height - 40, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
        align: "center",
      });
    doc.page.margins.bottom = originalBottomMargin;
  }

  doc.end();
  return done;
}

/**
 * Minimal, purpose-built markdown renderer -- not a general markdown-to-PDF
 * engine, just enough to handle this specific content's shape (#/###/####
 * headings, **bold** labels, one Markdown link). Kept deliberately small
 * rather than pulling in a heavier HTML-to-PDF pipeline for one page.
 */
function renderMarkdownToPdf(doc: PDFKit.PDFDocument, markdown: string): void {
  const lines = markdown.split("\n");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") {
      doc.moveDown(0.5);
      continue;
    }

    if (line.startsWith("#### ")) {
      doc.moveDown(0.5).font("Helvetica-Bold").fontSize(13).fillColor("#1a1a1a").text(line.slice(5));
      continue;
    }
    if (line.startsWith("### ")) {
      doc.moveDown(0.8).font("Helvetica-Bold").fontSize(15).fillColor("#1a1a1a").text(line.slice(4));
      continue;
    }
    if (line.startsWith("# ")) {
      doc.font("Helvetica-Bold").fontSize(22).fillColor("#1a1a1a").text(line.slice(2));
      doc.moveDown(0.3);
      continue;
    }

    // Markdown link -- e.g. "[Apply for a pilot](https://...)". Rendered
    // as underlined, clickable text via pdfkit's built-in link option
    // rather than raw markdown syntax leaking into the PDF.
    const linkMatch = line.match(/^\[([^\]]+)\]\(([^)]+)\)(.*)$/);
    if (linkMatch) {
      const [, text, url, rest] = linkMatch;
      doc.font("Helvetica").fontSize(10.5).fillColor("#1a1a1a");
      doc.text(text, { continued: true, link: url, underline: true });
      doc.fillColor("#1a1a1a").text(rest, { link: undefined, underline: false });
      continue;
    }

    // Bullet list item.
    const isBullet = line.startsWith("- ");
    const content = isBullet ? line.slice(2) : line;

    // Inline **bold** segments within an otherwise plain paragraph/bullet.
    const segments = content.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
    doc.fontSize(10.5).fillColor("#1a1a1a");
    const prefix = isBullet ? "•  " : "";
    segments.forEach((seg, i) => {
      const isBold = seg.startsWith("**") && seg.endsWith("**");
      const text = isBold ? seg.slice(2, -2) : seg;
      doc.font(isBold ? "Helvetica-Bold" : "Helvetica");
      doc.text(i === 0 ? prefix + text : text, { continued: i < segments.length - 1, indent: isBullet ? 12 : 0 });
    });
    doc.moveDown(0.4);
  }
}
