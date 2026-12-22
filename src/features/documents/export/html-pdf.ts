import { toCanvas } from "html-to-image";
import { PDFDocument } from "pdf-lib";

// PDFs made in the browser, at no cost and with no server: the page is
// laid out by the browser, each page is drawn to an image (html-to-image) and the
// images are put on US Letter pages (pdf-lib). Text in these PDFs is an image, and
// a complex Word layout can differ slightly from Word (the screen says so).
// Nothing is sent anywhere: the only requests are the files already on the page.

const LETTER = { width: 612, height: 792 };
const PIXEL_RATIO = 2;
// What may hold a page break between it and what comes before it.
const BREAKABLE = "h1, h2, h3, h4, p, li, tr, img, section";

// Off-screen, laid out at a fixed width, never visible.
async function withOffscreenHost<T>(width: number, run: (host: HTMLElement) => Promise<T>): Promise<T> {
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
async function settled(root: HTMLElement, timeoutMs = 15_000) {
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

// Where to cut a tall element into pages of `pageHeight` CSS pixels: at a forced
// break (break-before: page), else at the last place a new block starts on the
// page, so a line, row or picture isn't cut in half.
export function pageSlices(root: HTMLElement, pageHeight: number): [number, number][] {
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
    const limit = start + pageHeight;
    const hard = forced.find((at) => at > start && at <= limit);
    let end: number;
    if (hard !== undefined) end = hard;
    else if (limit >= total) end = total;
    else {
      // The last block start on this page, if the page is at least a third full.
      const soft = starts.filter((at) => at > start + pageHeight / 3 && at <= limit).pop();
      end = soft ?? limit;
    }
    slices.push([start, end]);
    start = end;
  }
  return slices.length ? slices : [[0, Math.max(total, 1)]];
}

// One region of an element as PNG bytes.
async function capture(el: HTMLElement, from: number, height: number) {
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

// Elements as wide as a page, each cut into as many pages as it needs.
async function pagedPdf(bodies: HTMLElement[]): Promise<Blob> {
  const pdf = await PDFDocument.create();
  for (const body of bodies) {
    // Points per CSS pixel: the body fills the page's width.
    const scale = LETTER.width / (body.scrollWidth || body.getBoundingClientRect().width || 1);
    for (const [from, to] of pageSlices(body, Math.max(100, LETTER.height / scale))) {
      const page = pdf.addPage([LETTER.width, LETTER.height]);
      const shot = await capture(body, from, to - from);
      const height = shot.height * scale;
      page.drawImage(await pdf.embedPng(shot.bytes), { x: 0, y: LETTER.height - height, width: shot.width * scale, height });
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
    return pagedPdf(pages);
  });
}
