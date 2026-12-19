import type { Editor } from "@tiptap/core";
import { selectedLines } from "../tasks/taskify-split";
import { fieldName } from "./insert-text";

// The text selected on the page for Taskify: in a text box or multi-line
// box, in the rich-text editor, or anywhere else on the page (notes,
// messages, record fields), by mouse or by touch. With the name of where it
// was selected ("Planning notes"), for the review list's note.

export type SelectedText = { text: string; lines: number; source: string };

const cut = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 40 ? `${clean.slice(0, 39)}…` : clean;
};

// The name of the part of the page an element is in: its labelled section
// or card heading, else the page's title.
function placeName(element: Element | null): string {
  const labelled = element?.closest("section[aria-label], [role='region'][aria-label], article[aria-label]");
  const label = labelled?.getAttribute("aria-label")?.trim();
  if (label) return cut(label);
  const card = element?.closest("section, article, .card, [data-block]");
  const heading = card?.querySelector("h1, h2, h3, h4")?.textContent?.trim();
  if (heading) return cut(heading);
  return cut(document.querySelector("#main-content h1, main h1, h1")?.textContent ?? "");
}

const of = (text: string, source: string): SelectedText | null => {
  const lines = selectedLines(text).length;
  return lines ? { text, lines, source } : null;
};

// The text box last in focus outside the bar: a keyboard user has tabbed
// from it to the bar, and it keeps its selection.
let lastBox: HTMLInputElement | HTMLTextAreaElement | null = null;
const isBox = (element: unknown): element is HTMLInputElement | HTMLTextAreaElement =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && element.type !== "password");
if (typeof document !== "undefined")
  document.addEventListener("focusin", (event) => {
    const target = event.target as Element | null;
    if (target?.closest?.("[data-action-bar]")) return;
    lastBox = isBox(target) ? target : null;
  }, true);

export function readSelection(): SelectedText | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement;
  // A text box keeps its selection to itself.
  const box = active?.closest("[data-action-bar]") ? lastBox : active;
  if (isBox(box) && box.isConnected) {
    const start = box.selectionStart ?? 0;
    const end = box.selectionEnd ?? 0;
    if (end > start) return of(box.value.slice(start, end), fieldName(box) || placeName(box));
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement ?? null;
  if (anchor?.closest("[data-action-bar]")) return null;
  // The rich-text editor: its own lines (paragraphs and list items).
  const dom = anchor?.closest(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
  const editor = dom?.editor;
  if (editor && !editor.state.selection.empty) {
    const { from, to } = editor.state.selection;
    return of(editor.state.doc.textBetween(from, to, "\n", "\n"), fieldName(editor.view.dom as HTMLElement) || placeName(dom));
  }
  return of(selection.toString(), placeName(anchor));
}
