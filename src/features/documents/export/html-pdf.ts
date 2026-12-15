import { toCanvas } from "html-to-image";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

// PDFs made in the browser, at no cost and with no server: the page is
// laid out by the browser, each page is drawn to an image (html-to-image) and the
// images are put on US Letter pages (pdf-lib). Text in these PDFs is an image, and
// a complex Word layout can differ slightly from Word (the screen says so).
// Nothing is sent anywhere: the only requests are the files already on the page.

const LETTER = { width: 612, height: 792 };
const PIXEL_RATIO = 2;
// What may hold a page break between it and what comes before it.
const BREAKABLE = "h1, h2, h3, h4, p, li, tr, img, section, .beo-print-area, .print-section";

// Off-screen, laid out at a fixed width, never visible.
export async function withOffscreenHost<T>(width: number, run: (host: HTMLElement) => Promise<T>): Promise<T> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  // Paper in every mode: the light colours, whatever the person's appearance.
  host.className = "theme-light";
  Object.assign(host.style, { position: "fixed", left: "-20000px", top: "0", width: `${width}px`, background: "#fff", pointerEvents: "none" });
  document.body.appendChild(host);
  try {
    return await run(host);
  } finally {
    host.remove();
  }
}

// Waits until every image inside has loaded (or failed) and nothing is still loading.
export async function settled(root: HTMLElement, timeoutMs = 15_000) {
  const started = Date.now();
  let stableSince = 0;
  for (;;) {
    const busy =
      Array.from(root.querySelectorAll("img")).some((img) => !img.complete) ||
      root.querySelector('[role="status"], .loading-skeleton, [aria-busy="true"]') !== null;
    if (!busy) {
      stableSince ||= Date.now();
      if (Date.now() - stableSince >= 400) return;
    } else stableSince = 0;
    if (Date.now() - started > timeoutMs) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const top = (el: Element, root: Element) => el.getBoundingClientRect().top - root.getBoundingClientRect().top;

// Where to cut a tall element into pages of `pageHeight` CSS pixels (the first
// page `firstHeight`, when its header takes room the others don't): at a forced
// break (break-before: page), else at the last place a new block starts on the
// page, so a line, row or picture isn't cut in half.
export function pageSlices(root: HTMLElement, pageHeight: number, firstHeight = pageHeight): [number, number][] {
  const total = Math.ceil(root.scrollHeight || root.getBoundingClientRect().height);
  const starts: number[] = [];
  const forced: number[] = [];
  for (const el of Array.from(root.querySelectorAll(BREAKABLE))) {
    const at = Math.round(top(el, root));
    if (at <= 0 || at >= total) continue;
    starts.push(at);
    const style = getComputedStyle(el);
    if (style.breakBefore === "page" || style.pageBreakBefore === "always") forced.push(at);
  }
  starts.sort((a, b) => a - b);
  forced.sort((a, b) => a - b);
  const slices: [number, number][] = [];
  let start = 0;
  while (start < total) {
    const height = slices.length ? pageHeight : firstHeight;
    const limit = start + height;
    const hard = forced.find((at) => at > start && at <= limit);
    let end: number;
    if (hard !== undefined) end = hard;
    else if (limit >= total) end = total;
    else {
      // The last block start on this page, if the page is at least a third full.
      const soft = starts.filter((at) => at > start + height / 3 && at <= limit).pop();
      end = soft ?? limit;
    }
    slices.push([start, end]);
    start = end;
  }
  return slices.length ? slices : [[0, Math.max(total, 1)]];
}

// One region of an element as PNG bytes.
async function capture(el: HTMLElement, from = 0, height = el.scrollHeight) {
  const width = el.scrollWidth || el.getBoundingClientRect().width;
  const canvas = await toCanvas(el, {
    pixelRatio: PIXEL_RATIO,
    backgroundColor: "#ffffff",
    // Fonts come from the page itself; html-to-image would otherwise fetch them.
    skipFonts: true,
    width,
    height: Math.max(1, height),
    style: { transform: `translateY(${-from}px)`, transformOrigin: "top left", margin: "0" },
  });
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((made) => (made ? resolve(made) : reject(new Error("The page could not be drawn."))), "image/png"),
  );
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

export type PagedSource = {
  // The part cut into pages.
  body: HTMLElement;
  // Repeated at the top and bottom of every page, as in the print view.
  header?: HTMLElement | null;
  footer?: HTMLElement | null;
  // The header on page 1 only; pages 2+ use its room for the body.
  headerOnce?: boolean;
  // Page margin in points.
  margin?: number;
  pageNumbers?: boolean;
};

export async function pagedPdf(sources: PagedSource[]): Promise<Blob> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const source of sources) {
    const margin = source.margin ?? 36;
    const cssWidth = source.body.scrollWidth || source.body.getBoundingClientRect().width || 1;
    // Points per CSS pixel: the body fills the width between the margins.
    const scale = (LETTER.width - 2 * margin) / cssWidth;
    const header = source.header ? await capture(source.header) : null;
    const footer = source.footer ? await capture(source.footer) : null;
    const [headerImage, footerImage] = await Promise.all([header && pdf.embedPng(header.bytes), footer && pdf.embedPng(footer.bytes)]);
    const headerRoom = (header?.height ?? 0) * scale;
    const reserved = (footer?.height ?? 0) * scale + (source.pageNumbers ? 14 : 0);
    const heightCss = (room: number) => Math.max(100, (LETTER.height - 2 * margin - reserved - room) / scale);
    const firstHeightCss = heightCss(headerRoom);
    const slices = pageSlices(source.body, source.headerOnce ? heightCss(0) : firstHeightCss, firstHeightCss);
    for (const [index, [from, to]] of slices.entries()) {
      const page = pdf.addPage([LETTER.width, LETTER.height]);
      let y = LETTER.height - margin;
      if (headerImage && header && (index === 0 || !source.headerOnce)) {
        y -= header.height * scale;
        page.drawImage(headerImage, { x: margin, y, width: header.width * scale, height: header.height * scale });
      }
      const shot = await capture(source.body, from, to - from);
      const image = await pdf.embedPng(shot.bytes);
      y -= shot.height * scale;
      page.drawImage(image, { x: margin, y, width: shot.width * scale, height: shot.height * scale });
      let bottom = margin;
      if (source.pageNumbers) {
        const label = `Page ${index + 1} of ${slices.length}`;
        page.drawText(label, { x: LETTER.width - margin - font.widthOfTextAtSize(label, 8), y: bottom, size: 8, font, color: rgb(0.4, 0.4, 0.4) });
        bottom += 14;
      }
      if (footerImage && footer)
        page.drawImage(footerImage, { x: margin, y: bottom, width: footer.width * scale, height: footer.height * scale });
    }
  }
  const bytes = await pdf.save();
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}

// A Word file as a PDF: docx-preview lays the document out as pages in the
// browser (its own pages, headers and footers), which are drawn onto Letter pages.
export async function docxToPdf(file: Blob): Promise<Blob> {
  const { renderAsync } = await import("docx-preview");
  return withOffscreenHost(816, async (host) => {
    await renderAsync(file, host, host, {
      inWrapper: false,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
      useBase64URL: true,
      experimental: true,
    });
    await settled(host);
    const pages = Array.from(host.querySelectorAll<HTMLElement>("section.docx"));
    if (!pages.length) throw new Error("The Word document could not be laid out as pages.");
    // A docx page is already a whole page with its margins; long ones (no stored
    // page breaks) are cut at the page height.
    return pagedPdf(pages.map((body) => ({ body, margin: 0 })));
  });
}
