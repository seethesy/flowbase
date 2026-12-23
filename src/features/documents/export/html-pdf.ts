import { withDocxPages } from "./docx-pages";
import { startImagePdf } from "./image-pdf-writer";
import { countersAfter, pictureAddress, pictureOf, shownSize } from "./page-picture";
import { aborted, inSteps, turn } from "./steps";

// PDFs made in the browser, at no cost and with no server: the page is laid out by
// the browser, each page is drawn as a picture and the pictures are put on US
// Letter pages. Text in these PDFs is a picture, and a complex Word layout can
// differ slightly from Word (the screen says so). Nothing is sent anywhere.
//
// The app stays usable meanwhile: the work is cut into short steps with a turn for
// everything else between them, each page is drawn a band at a time, and the file
// is compressed in a worker.

const LETTER = { width: 612, height: 792 };
const PIXEL_RATIO = 2;
// How much of a page is drawn in one go, in CSS pixels.
const BAND = 128;
// How long a page's pictures may take to be ready to draw.
const READY = 3_000;
// What may hold a page break between it and what comes before it.
const BREAKABLE = "h1, h2, h3, h4, p, li, tr, img, section";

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

function* bytesOf(base64: string): Generator<void, Uint8Array<ArrayBuffer>> {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  yield;
  for (let at = 0; at < text.length; at += 1) {
    bytes[at] = text.charCodeAt(at);
    if (at % 65_536 === 65_535) yield;
  }
  return bytes;
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The picture could not be read."));
    reader.readAsDataURL(blob);
  });

// A photo as sharp as the page needs it and no more: a camera's picture shown in a
// corner would otherwise be decoded whole for every page it is drawn on.
async function smallerPicture(img: HTMLImageElement, signal?: AbortSignal): Promise<string | null> {
  const shown = shownSize(img);
  const width = Math.ceil(shown.width * PIXEL_RATIO);
  const height = Math.ceil(shown.height * PIXEL_RATIO);
  const [, base64] = /^data:[^,]*;base64,(.*)$/s.exec(img.src) ?? [];
  if (!base64 || !width || !height || img.naturalWidth * img.naturalHeight <= width * height * 1.5) return null;
  const bytes = await inSteps(bytesOf(base64), { signal });
  // Neither blocks: the picture is decoded, resized and packed off this thread.
  const bitmap = await createImageBitmap(new Blob([bytes]), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
  signal?.throwIfAborted();
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  // A JPEG has nothing to see through; anything else may.
  const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/png";
  const packed = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  return packed && dataUrl(packed);
}

// A picture of part of a page, ready to be drawn.
async function loadPicture(address: string, signal?: AbortSignal) {
  const image = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("The page could not be drawn."));
  });
  image.src = address;
  await Promise.race([loaded, aborted(signal)]);
  // Some browsers call it loaded before the pictures inside it are; none may keep
  // the page waiting.
  let timer = 0;
  await Promise.race([
    image.decode().catch(() => undefined),
    new Promise((resolve) => { timer = window.setTimeout(resolve, READY); }),
    aborted(signal),
  ]).finally(() => clearTimeout(timer));
  return image;
}

type Pdf = ReturnType<typeof startImagePdf>;

// One page of the PDF: `image` drawn from the top, `scale` points to a CSS pixel.
async function drawPage(pdf: Pdf, image: HTMLImageElement, width: number, height: number, scale: number, signal?: AbortSignal) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(width * PIXEL_RATIO);
  // Read back after every band, so it is drawn where it can be read.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("The page could not be drawn.");
  const rows = Math.floor(height * PIXEL_RATIO);
  pdf.startPage({ pixels: { width: canvas.width, height: rows }, paper: LETTER, drawn: { width: width * scale, height: height * scale } });
  for (let from = 0; from < rows; from += BAND * PIXEL_RATIO) {
    await turn(signal);
    // Setting the height clears the canvas too.
    canvas.height = Math.min(BAND * PIXEL_RATIO, rows - from);
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, -from, canvas.width, rows);
    pdf.addBand(context.getImageData(0, 0, canvas.width, canvas.height).data);
  }
  await pdf.endPage();
}

// A Word file as a PDF: docx-preview lays the document out as pages in the
// browser (its own pages, headers and footers), which are drawn onto Letter pages.
// Rejects with the signal's reason once it is aborted, and stops working.
export async function docxToPdf(file: Blob, { signal }: { signal?: AbortSignal } = {}): Promise<Blob> {
  return withDocxPages(file, signal, async ({ pages, counters: starting }) => {
    const pictures = new Map<Element, string>();
    for (const img of pages.flatMap((page) => [...page.querySelectorAll("img")])) {
      await turn(signal);
      // One that can't be made smaller is drawn as it is.
      const smaller = await smallerPicture(img, signal).catch(() => null);
      signal?.throwIfAborted();
      if (smaller) pictures.set(img, smaller);
    }
    const pdf = startImagePdf(signal);
    let counters: ReadonlyMap<string, number> = starting;
    try {
      for (const page of pages) {
        await turn(signal);
        const width = page.scrollWidth || page.getBoundingClientRect().width || 1;
        // Points to a CSS pixel: the page fills the paper's width.
        const scale = LETTER.width / width;
        // A docx page is already a whole page with its margins; long ones (no
        // stored page breaks) are cut at the page height.
        const slices = pageSlices(page, Math.max(100, LETTER.height / scale));
        const picture = await inSteps(pictureOf(page, counters, pictures), { signal });
        counters = countersAfter(picture);
        for (const [from, to] of slices) {
          await turn(signal);
          const image = await loadPicture(pictureAddress(picture, from, to), signal);
          await drawPage(pdf, image, width, to - from, scale, signal);
        }
      }
      return await pdf.file();
    } finally {
      pdf.close();
    }
  });
}
