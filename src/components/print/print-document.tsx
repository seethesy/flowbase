import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./print-document.css";

// Printing from a page: every Print button opens the
// browser's print dialog over the page the person is on. Nothing opens a new
// tab or moves to a /print/... page; those pages stay only as previews.

const PRINTING = "printing-document";
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

// Waits (at most a few seconds) until the printout's pictures have loaded, so
// a logo or photo isn't missing on paper.
async function drawn(root: HTMLElement | null, timeoutMs = 5_000) {
  const started = Date.now();
  let stableSince = 0;
  while (root && Date.now() - started < timeoutMs) {
    const busy = Array.from(root.querySelectorAll("img")).some((img) => !img.complete)
      || root.querySelector('[role="status"], .loading-skeleton, [aria-busy="true"]') !== null;
    if (busy) stableSince = 0;
    else if (!stableSince) stableSince = Date.now();
    else if (Date.now() - stableSince >= 250) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// A printout drawn by the app (the BEO print view, a recipe book, the kitchen
// menu, the pull list): it is drawn beside the app, in a portal on <body>, and
// while the dialog is open every other child of <body> is left out of the
// printout (display: none), so it starts at the top of page 1 and the hidden
// app takes no room. When the dialog closes, printed or cancelled, the page is
// as it was, scrolled where it was.
export function usePrintDocument() {
  const [printing, setPrinting] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!printing) return;
    let live = true;
    const { scrollX, scrollY } = window;
    document.body.classList.add(PRINTING);
    const done = () => {
      document.body.classList.remove(PRINTING);
      window.scrollTo(scrollX, scrollY);
      setPrinting(false);
    };
    window.addEventListener("afterprint", done, { once: true });
    void (async () => {
      await nextFrame();
      await drawn(root.current);
      if (live) window.print();
    })();
    return () => {
      live = false;
      window.removeEventListener("afterprint", done);
      document.body.classList.remove(PRINTING);
    };
  }, [printing]);
  return {
    printing,
    print: () => setPrinting(true),
    // The printout, on <body> while printing; nothing otherwise.
    portal: (render: () => ReactNode, className = "") =>
      printing ? createPortal(<div ref={root} className={`print-portal ${className}`.trim()}>{render()}</div>, document.body) : null,
  };
}

const asPdf = (blob: Blob) => (blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" }));

async function fetchPdf(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("The PDF could not be downloaded.");
  return response.blob();
}

// Prints a PDF from a hidden frame, so the print dialog shows the document
// itself over the page. The frame always loads a blob: URL of the PDF (fetched
// first when given a link), because a frame on another origin, such as a
// signed storage link, can't be asked to print. Rejects when it can't print;
// it never opens a new tab.
export async function printPdf(source: string | Blob): Promise<void> {
  const blob = asPdf(typeof source === "string" ? await fetchPdf(source) : source);
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.className = "print-pdf-frame";
  frame.title = "Print";
  const cleanUp = () => {
    frame.remove();
    URL.revokeObjectURL(url);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => {
        try {
          const target = frame.contentWindow;
          if (!target) throw new Error("The PDF could not be opened for printing.");
          target.focus();
          target.print();
          resolve();
        } catch (cause) {
          reject(cause instanceof Error ? cause : new Error("The PDF could not be printed."));
        }
      };
      frame.src = url;
      document.body.append(frame);
    });
  } catch (cause) {
    cleanUp();
    throw cause;
  }
  // The dialog may still be reading the frame; it goes once printing is long over.
  window.setTimeout(cleanUp, 60_000);
}

export const PRINT_PDF_ERROR = "The document couldn't be printed. Try again, or download it and print the file.";

// A Print button's state for a PDF: busy while the PDF is fetched and sent to
// the dialog (a second press does nothing), and the error to show in the page
// when it can't print.
export function usePdfPrint() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const print = async (source: string | Blob) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await printPdf(source);
    } catch {
      setError(PRINT_PDF_ERROR);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, setError, print };
}

// The Print button's icon while it works.
export function PrintBusy() {
  return <span className="loading-spinner print-busy" aria-hidden="true" />;
}
