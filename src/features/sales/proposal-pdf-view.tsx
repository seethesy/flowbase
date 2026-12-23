import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ProposalVersion } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { LoadingIndicator } from "../../components/shared";
import type { PdfFile } from "../../components/print/pdf-actions";
import { fetchFile } from "../documents/export/download";
import { useMadePdf, type MadePdf } from "../documents/export/made-pdf";
import { DocumentFailed } from "./document-page";
import { keptProposals } from "./kept-proposals";

// A document as a PDF, every page, scrolling vertically and as wide as the page's
// content area.

// A proposal version's PDF: the stored one when it has one, else its Word file laid
// out and drawn in the browser. Nothing is requested but the stored file.
export async function proposalPdf(version: Pick<ProposalVersion, "docx" | "pdf">, signal?: AbortSignal): Promise<Blob> {
  if (version.pdf) return fetchFile(version.pdf.url, signal);
  if (!version.docx) throw new Error("This version has no file.");
  const [file, { docxToPdf }] = await Promise.all([fetchFile(version.docx.url, signal), import("../documents/export/html-pdf")]);
  return docxToPdf(file, { signal });
}

// The signed links change on every reload; the version's files don't. With a
// `proposalId`, the PDF stays with that proposal as long as it is kept.
export const useProposalPdf = (version: ProposalVersion | undefined, proposalId?: string) =>
  useMadePdf(version?.id, (signal) => proposalPdf(version!, signal), proposalId ? {
    file: (versionId) => keptProposals.file(proposalId, versionId),
    keep: (versionId, file) => keptProposals.keep(proposalId, versionId, file),
  } : undefined);

const whyNotRead = (cause: unknown) =>
  cause instanceof Error && cause.name === "PasswordException" ? "This PDF is protected with a password, so it can't be shown here."
    : cause instanceof Error && ["InvalidPDFException", "FormatError"].includes(cause.name) ? "This PDF can't be read. It may be damaged."
      : "This PDF couldn't be shown.";

// The drawn pages of a PDF, for as long as the PDF is held: one that is kept shows
// again without being drawn again.
type Drawing = { width: number; canvases: HTMLCanvasElement[] };
const drawings = new WeakMap<PdfFile, Drawing>();
// Small changes (a scrollbar appearing) don't redraw every page.
const sameWidth = (one: number, other: number) => Math.abs(one - other) <= 24;

// The pages take their place at once and appear one by one, under the loading
// indicator until the first is there. When it can't be shown, the reason and Try
// again stand there instead.
export function ProposalPdfView({ pdf: { pdf, error, loading, retry }, loadingLabel, label = "Proposal PDF", onPages }: {
  pdf: MadePdf;
  // The page count, for the Document card's "Page 1 of N".
  onPages?: (pages: number) => void;
  loadingLabel?: ReactNode;
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [renderError, setRenderError] = useState("");
  const [pages, setPages] = useState(0);
  // The file whose pages are on screen: some of them, or all.
  const [shown, setShown] = useState<{ pdf: PdfFile; whole: boolean } | null>(() => (pdf && drawings.has(pdf) ? { pdf, whole: true } : null));
  const onPagesRef = useRef(onPages);
  onPagesRef.current = onPages;
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setWidth((current) => {
      const next = Math.floor(element.clientWidth);
      return sameWidth(next, current) ? current : next;
    });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // What the container holds, for a redraw at another width.
  const holds = useRef<PdfFile | null>(null);
  useLayoutEffect(() => {
    const drawing = pdf && drawings.get(pdf);
    if (!drawing || !container.current) return;
    container.current.replaceChildren(...drawing.canvases);
    holds.current = pdf;
    setPages(drawing.canvases.length);
    onPagesRef.current?.(drawing.canvases.length);
    setShown({ pdf, whole: true });
  }, [pdf]);
  useEffect(() => {
    const element = container.current;
    if (!pdf || !element || !width || sameWidth(drawings.get(pdf)?.width ?? 0, width)) return;
    let cancelled = false;
    setRenderError("");
    // Pages already there stay until the redrawn ones are all ready.
    const redrawn = holds.current === pdf;
    if (!redrawn) {
      element.replaceChildren();
      element.scrollTop = 0;
      holds.current = null;
    }
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      const data = new Uint8Array(await pdf.blob.arrayBuffer());
      if (cancelled) return;
      const document = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
      try {
        if (cancelled) return;
        setPages(document.numPages);
        onPagesRef.current?.(document.numPages);
        const canvases: HTMLCanvasElement[] = [];
        const ratio = window.devicePixelRatio || 1;
        for (let number = 1; number <= document.numPages; number += 1) {
          const page = await document.getPage(number);
          if (cancelled) return;
          const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
          const canvas = window.document.createElement("canvas");
          canvas.className = "proposal-pdf-page";
          canvas.width = Math.floor(viewport.width * ratio);
          canvas.height = Math.floor(viewport.height * ratio);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Page ${number} of ${document.numPages}`);
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] }).promise;
          if (cancelled) return;
          canvases.push(canvas);
          if (!redrawn) {
            element.append(canvas);
            setShown({ pdf, whole: false });
          }
        }
        if (redrawn) element.replaceChildren(...canvases);
        holds.current = pdf;
        drawings.set(pdf, { width, canvases });
        setShown({ pdf, whole: true });
      } finally {
        await document.destroy();
      }
    })().catch((cause: unknown) => {
      if (cancelled) return;
      element.replaceChildren();
      holds.current = null;
      setRenderError(whyNotRead(cause));
    });
    return () => { cancelled = true; };
  }, [pdf, width]);
  const failed = error || renderError;
  const drawn = shown && shown.pdf === pdf ? shown : null;
  const again = () => {
    setRenderError("");
    retry();
  };
  const waiting = !failed && (loading || (pdf !== null && !drawn?.whole));
  return (
    <div className="proposal-pdf theme-light" aria-label={label} aria-busy={waiting} data-pages={pages || undefined}>
      <div ref={container} className="proposal-pdf-pages" />
      {(failed || (waiting && !drawn)) && <div className="proposal-pdf-instead">
        {failed ? <DocumentFailed message={failed} onRetry={again} />
          : <LoadingIndicator label={loadingLabel ?? <T id="proposal-page.pdf.loading-proposal">Loading proposal…</T>} />}
      </div>}
    </div>
  );
}
