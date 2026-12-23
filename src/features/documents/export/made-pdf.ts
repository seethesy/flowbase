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

// The PDF of `key`, made once for it; undefined while there is nothing to make.
// The work stops when the page is left or the key changes, and the file's link is
// released then.
export function useMadePdf(key: string | undefined, make: (signal: AbortSignal) => Promise<Blob>): MadePdf {
  const [state, setState] = useState<{ key: string; pdf?: PdfFile; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const how = useRef(make);
  how.current = make;
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    let made: PdfFile | null = null;
    setState({ key });
    how.current(stop.signal).then((blob) => {
      if (stop.signal.aborted) return;
      made = { blob, url: URL.createObjectURL(blob) };
      setState({ key, pdf: made });
    }).catch((cause: unknown) => {
      if (!stop.signal.aborted) setState({ key, error: reason(cause) });
    });
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made.url);
    };
  }, [key, attempt]);

  const mine = key && state?.key === key ? state : null;
  const waiting = useRef<{ resolve: (pdf: PdfFile) => void; reject: (cause: Error) => void }[]>([]);
  useEffect(() => {
    if (mine?.pdf) for (const one of waiting.current.splice(0)) one.resolve(mine.pdf);
    else if (mine?.error) for (const one of waiting.current.splice(0)) one.reject(new Error(mine.error));
  }, [mine]);
  return {
    pdf: mine?.pdf ?? null,
    error: mine?.error ?? "",
    loading: Boolean(key) && !mine?.pdf && !mine?.error,
    ready: () => mine?.pdf ? Promise.resolve(mine.pdf)
      : mine?.error ? Promise.reject(new Error(mine.error))
      : new Promise<PdfFile>((resolve, reject) => waiting.current.push({ resolve, reject })),
    retry: () => setAttempt((count) => count + 1),
  };
}
