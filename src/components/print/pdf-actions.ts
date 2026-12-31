import { useEffect, useRef, useState } from "react";
import { useCopy } from "../../app/copy";
import { usePdfPrint } from "./print-document";

// A finished PDF: the file, and its link.
export type PdfFile = { blob: Blob; url: string };

type WaitingTab = { show: (url: string) => void; fail: (reason: string) => void; close: () => void };

// A browser opens a new tab only during the press itself, not once some work is
// done. So the tab opens at once, says that the PDF is on its way, and goes to
// the PDF when it is there. Null when the browser wouldn't open one.
function openWaitingTab(words: { title: string; body: string }): WaitingTab | null {
  const tab = window.open("", "_blank");
  if (!tab) return null;
  const line = tab.document.createElement("p");
  line.setAttribute("role", "status");
  line.style.font = "16px system-ui, sans-serif";
  line.style.padding = "24px";
  const say = (title: string, body: string) => {
    tab.document.title = title;
    line.textContent = body;
  };
  say(words.title, words.body);
  tab.document.body.append(line);
  return {
    show: (url) => { if (!tab.closed) tab.location.replace(url); },
    fail: (reason) => { if (!tab.closed) say(words.title, reason); },
    close: () => tab.close(),
  };
}

// Open PDF and Print for a PDF that may still be on its way. Pressed early, each
// says that it is waiting and carries on by itself once `ready` answers. Leaving
// the page calls both off.
export function usePdfActions(ready: () => Promise<PdfFile>) {
  const words = {
    title: useCopy("print.pdf-actions.tab-title", "Preparing the PDF"),
    body: useCopy("print.pdf-actions.tab-body", "The PDF opens here as soon as it's ready."),
  };
  const printer = usePdfPrint();
  const [opening, setOpening] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const tab = useRef<WaitingTab | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      tab.current?.close();
    };
  }, []);

  const open = async () => {
    if (opening) return;
    setError("");
    setOpening(true);
    const waiting = tab.current = openWaitingTab(words);
    try {
      const { url } = await ready();
      if (!here.current) return;
      if (waiting) waiting.show(url);
      else setError("Your browser blocked the new tab. Press Open PDF again.");
    } catch (cause) {
      if (!here.current) return;
      waiting?.fail((cause as Error).message);
      setError((cause as Error).message);
    } finally {
      tab.current = null;
      if (here.current) setOpening(false);
    }
  };
  // Prints the PDF, or another version of it.
  const print = async (file: () => Promise<Pick<PdfFile, "blob">> = ready) => {
    if (preparing || printer.busy) return;
    setError("");
    printer.setError("");
    setPreparing(true);
    try {
      const { blob } = await file();
      if (here.current) await printer.print(blob);
    } catch (cause) {
      if (here.current) setError((cause as Error).message);
    } finally {
      if (here.current) setPreparing(false);
    }
  };
  return { open, print, opening, preparing: preparing && !printer.busy, printing: preparing || printer.busy, error: error || printer.error };
}
