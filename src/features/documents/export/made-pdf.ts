import { useEffect, useRef, useState } from "react";
import type { PdfFile } from "../../../components/print/pdf-actions";

// What a page needs to show a PDF that is fetched or made in the browser, and to
// open and print it.
export type MadePdf = {
  pdf: PdfFile | null;
  // Why there is none.
  error: string;
  loading: boolean;
  // Answers with it, however early it is asked.
  ready: () => Promise<PdfFile>;
  retry: () => void;
};

// Our own errors say what happened; one the browser or a library raised doesn't.
const reason = (cause: unknown) => (cause instanceof Error && cause.name === "Error" ? cause.message : "This document couldn't be shown.");

// Where finished PDFs outlive the page that made them.
export type PdfKeeper = {
  file: (key: string) => PdfFile | null;
  // Whether it takes the file, and with it the release of its link.
  keep: (key: string, file: PdfFile) => boolean;
};

// The PDF of `key`, made once for it; undefined while there is nothing to make.
// The work stops when the page is left or the key changes, and the file's link is
// released then, unless a keeper took it.
export function useMadePdf(key: string | undefined, make: (signal: AbortSignal) => Promise<Blob>, keeper?: PdfKeeper): MadePdf {
  const [state, setState] = useState<{ key: string; pdf?: PdfFile; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const how = useRef({ make, keeper });
  how.current = { make, keeper };
  const again = useRef(false);
  useEffect(() => {
    if (!key) return;
    const kept = again.current ? null : how.current.keeper?.file(key);
    again.current = false;
    if (kept) {
      setState({ key, pdf: kept });
      return;
    }
    const stop = new AbortController();
    // The link this page has to release.
    let own = "";
    setState({ key });
    how.current.make(stop.signal).then((blob) => {
      if (stop.signal.aborted) return;
      const pdf = { blob, url: URL.createObjectURL(blob) };
      if (!how.current.keeper?.keep(key, pdf)) own = pdf.url;
      setState({ key, pdf });
    }).catch((cause: unknown) => {
      if (!stop.signal.aborted) setState({ key, error: reason(cause) });
    });
    return () => {
      stop.abort();
      if (own) URL.revokeObjectURL(own);
    };
  }, [key, attempt]);

  const mine = key && state?.key === key ? state : null;
  // A kept one is there from the first moment.
  const pdf = (mine ? mine.pdf : key && keeper?.file(key)) || null;
  const error = mine?.error ?? "";
  const waiting = useRef<{ resolve: (pdf: PdfFile) => void; reject: (cause: Error) => void }[]>([]);
  useEffect(() => {
    if (pdf) for (const one of waiting.current.splice(0)) one.resolve(pdf);
    else if (error) for (const one of waiting.current.splice(0)) one.reject(new Error(error));
  }, [pdf, error]);
  return {
    pdf,
    error,
    loading: Boolean(key) && !pdf && !error,
    ready: () => pdf ? Promise.resolve(pdf)
      : error ? Promise.reject(new Error(error))
      : new Promise<PdfFile>((resolve, reject) => waiting.current.push({ resolve, reject })),
    retry: () => {
      again.current = true;
      setAttempt((count) => count + 1);
    },
  };
}
