import { useEffect, useRef, useState } from "react";
import type { ProposalVersion } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { ErrorText, LoadingIndicator } from "../../components/shared";
import type { ReactNode } from "react";
import { proposalExport } from "../documents/export/proposal-export";

// The current version as a PDF, every page, scrolling vertically and
// as wide as the page's content area. The source is the version's stored PDF,
// else the PDF made in the browser from its .docx.

export type ProposalPdf = { blob: Blob; url: string; fileName: string };

// The version's PDF, fetched (or made) once per version. The blob URL backs the
// Open button and the view, and is released when the version changes. `ready`
// answers with it, however early it is asked.
export function useProposalPdf(eventTitle: string, version: ProposalVersion | undefined) {
  const [state, setState] = useState<{ versionId: string; pdf?: ProposalPdf; error?: string } | null>(null);
  const versionId = version?.id;
  // The signed links change on every reload; the version's files don't.
  const source = useRef(version);
  source.current = version;
  useEffect(() => {
    const current = source.current;
    if (!versionId || !current) return;
    let live = true;
    let url = "";
    setState({ versionId });
    proposalExport({ eventTitle, version: current.number, docx: current.docx, pdf: current.pdf }, "pdf")
      .then(({ blob, fileName }) => {
        url = URL.createObjectURL(blob);
        if (live) setState({ versionId, pdf: { blob, url, fileName } });
        else URL.revokeObjectURL(url);
      })
      .catch(() => {
        if (live) setState({ versionId, error: "This version's PDF couldn't be shown. Download it instead." });
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [versionId, eventTitle]);
  const mine = state?.versionId === versionId ? state : null;
  const waiting = useRef<{ resolve: (pdf: ProposalPdf) => void; reject: (cause: Error) => void }[]>([]);
  useEffect(() => {
    if (mine?.pdf) for (const one of waiting.current.splice(0)) one.resolve(mine.pdf);
    else if (mine?.error) for (const one of waiting.current.splice(0)) one.reject(new Error(mine.error));
  }, [mine]);
  const ready = () => mine?.pdf ? Promise.resolve(mine.pdf)
    : mine?.error ? Promise.reject(new Error(mine.error))
    : new Promise<ProposalPdf>((resolve, reject) => waiting.current.push({ resolve, reject }));
  return { pdf: mine?.pdf ?? null, error: mine?.error ?? "", loading: Boolean(versionId) && !mine?.pdf && !mine?.error, ready };
}

// The loading indicator shows until the pages are drawn, not just
// until the file arrives; a failed load replaces it with the error.
export function ProposalPdfView({ pdf, error, loading, loadingLabel, label = "Proposal PDF", onPages }: {
  pdf: ProposalPdf | null;
  // The page count, for the Document card's "Page 1 of N".
  onPages?: (pages: number) => void;
  error: string;
  loading: boolean;
  loadingLabel?: ReactNode;
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [renderError, setRenderError] = useState("");
  const [pages, setPages] = useState(0);
  // The blob whose pages are on screen.
  const [drawn, setDrawn] = useState<ProposalPdf | null>(null);
  const onPagesRef = useRef(onPages);
  onPagesRef.current = onPages;
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setWidth((current) => {
      const next = Math.floor(element.clientWidth);
      // Small changes (a scrollbar appearing) don't redraw every page.
      return Math.abs(next - current) > 24 ? next : current;
    });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pdf]);
  useEffect(() => {
    const element = container.current;
    if (!pdf || !element || !width) return;
    let cancelled = false;
    setRenderError("");
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      const document = await pdfjs.getDocument({ data: new Uint8Array(await pdf.blob.arrayBuffer()), isEvalSupported: false }).promise;
      try {
        if (cancelled) return;
        setPages(document.numPages);
        onPagesRef.current?.(document.numPages);
        const canvases: HTMLCanvasElement[] = [];
        const ratio = window.devicePixelRatio || 1;
        for (let number = 1; number <= document.numPages && !cancelled; number += 1) {
          const page = await document.getPage(number);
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
          canvases.push(canvas);
        }
        if (!cancelled) {
          element.replaceChildren(...canvases);
          setDrawn(pdf);
        }
      } finally {
        await document.destroy();
      }
    })().catch(() => {
      if (!cancelled) setRenderError("This version's PDF couldn't be shown. Download it instead.");
    });
    return () => { cancelled = true; };
  }, [pdf, width]);
  const failed = error || renderError;
  const waiting = !failed && (loading || (pdf !== null && drawn !== pdf));
  return (
    <div className="proposal-pdf theme-light" aria-label={label} aria-busy={waiting} data-pages={pages || undefined}>
      {waiting && <LoadingIndicator label={loadingLabel ?? <T id="proposal-page.pdf.loading-proposal">Loading proposal…</T>} />}
      <ErrorText message={failed} />
      <div ref={container} className="proposal-pdf-pages" />
    </div>
  );
}
