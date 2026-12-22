import { pdfLayoutBlocks, pdfLayoutSteps, type PdfLayoutBlock, type PdfPageLayout, type PdfRule, type PdfTextRun } from "../../../shared/pdf-layout";
import type { ProposalBlock } from "./proposal-docx";

// Read a PDF in the browser into the blocks a .docx gives
// (parseProposalDocx): paragraphs, headings and table rows, in reading order.
// Shared by the proposal review screen and the BEO import (readBeoFile). Text
// PDFs only: a scan has no text layer and gives no blocks.

type Pdfjs = Pick<typeof import("pdfjs-dist"), "getDocument" | "OPS">;
type Matrix = [number, number, number, number, number, number];

async function browserPdfjs(): Promise<Pdfjs> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  }
  return pdfjs;
}

const multiply = (m: Matrix, n: number[]): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const point = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// The horizontal rules a page draws: thin paths (lines) and the top and bottom
// edges of boxes (table cells), from each path's bounding box.
function pageRules(pdfjs: Pdfjs, list: { fnArray: number[]; argsArray: unknown[] }): PdfRule[] {
  const rules: PdfRule[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  list.fnArray.forEach((fn, index) => {
    const args = list.argsArray[index] as unknown[];
    if (fn === pdfjs.OPS.save) stack.push(ctm);
    else if (fn === pdfjs.OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === pdfjs.OPS.transform && Array.isArray(args) && args.length === 6) ctm = multiply(ctm, args as number[]);
    else if (fn === pdfjs.OPS.constructPath && Array.isArray(args) && Array.isArray(args[2]) && args[2].length === 4) {
      const [minX, minY, maxX, maxY] = args[2] as number[];
      const [x1, y1] = point(ctm, minX, minY);
      const [x2, y2] = point(ctm, maxX, maxY);
      const left = Math.min(x1, x2), right = Math.max(x1, x2), bottom = Math.min(y1, y2), top = Math.max(y1, y2);
      if (right - left < 8) return;
      if (top - bottom < 3) rules.push({ y: (top + bottom) / 2, x1: left, x2: right });
      else rules.push({ y: top, x1: left, x2: right }, { y: bottom, x1: left, x2: right });
    }
  });
  return rules;
}

// Each page's text runs (x, baseline y, width, font size) and rules.
export async function pdfPageLayouts(data: Uint8Array, pdfjs?: Pdfjs): Promise<PdfPageLayout[]> {
  const lib = pdfjs ?? await browserPdfjs();
  const pdf = await lib.getDocument({ data, isEvalSupported: false }).promise;
  const pages: PdfPageLayout[] = [];
  try {
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const [, , width, height] = page.view;
      const content = await page.getTextContent();
      const runs: PdfTextRun[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [a, b, c, d, x, y] = item.transform as number[];
        runs.push({ text: item.str, x, y, width: item.width, size: Math.hypot(c, d) || Math.hypot(a, b) || item.height });
      }
      const rules = runs.length ? pageRules(lib, await page.getOperatorList()) : [];
      pages.push({ width, height, runs, rules });
    }
  } finally {
    await pdf.destroy();
  }
  return pages;
}

export async function parseProposalPdf(file: Blob, pdfjs?: Pdfjs): Promise<ProposalBlock[]> {
  return pdfLayoutBlocks(await pdfPageLayouts(new Uint8Array(await file.arrayBuffer()), pdfjs));
}

// The blocks, and whether the PDF carries a DocuSign envelope id (a signed
// file, an imported proposal for a new lead then starts at Closed).
export async function readProposalPdf(file: Blob, pdfjs?: Pdfjs): Promise<{ blocks: ProposalBlock[]; envelope: boolean }> {
  const pages = await pdfPageLayouts(new Uint8Array(await file.arrayBuffer()), pdfjs);
  return {
    blocks: pdfLayoutBlocks(pages),
    envelope: pages.some((page) => page.runs.some((run) => /docusign envelope id/i.test(run.text))),
  };
}

// Runs stepped work, giving the browser a turn whenever a stretch has taken a
// while, so the page keeps answering however long the file is.
export async function inSteps<Result>(work: Generator<void, Result>, stretchMs = 12): Promise<Result> {
  let started = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - started < stretchMs) continue;
    await new Promise((resolve) => setTimeout(resolve, 0));
    started = performance.now();
  }
}

// Every line of the PDF, page furniture included (each different line once),
// for the proposal editor (structured-editor/proposal-from-pdf.ts).
export async function readProposalPdfLines(file: Blob, pdfjs?: Pdfjs): Promise<PdfLayoutBlock[]> {
  return inSteps(pdfLayoutSteps(await pdfPageLayouts(new Uint8Array(await file.arrayBuffer()), pdfjs), { keepRepeated: true }));
}
