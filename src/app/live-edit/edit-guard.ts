// While an Admin edits, nothing on the page acts. Buttons, links,
// row items, notes, toggles and form controls on the page are intercepted here,
// once, at the document (capture phase), not per component: a press selects
// (the element's own pointer-down still selects it), a click or Enter/Space
// does nothing, and typing never reaches a control. A double click on words
// opens the wording editor (see <T> and the input placeholder handler). The
// editor's own chrome (toolbars, grid guides, the wording editor, the
// canvas text inputs) is left alone. The section tabs above the
// page are inert too (the sidebar isn't shown while editing); the editor's
// Page menu moves between pages.

import { EDIT_PAGE_SCOPE } from "../copy";

// The page's content while editing (the zoomed page), and the heading's tabs
// above it.
export const PAGE_SCOPE = EDIT_PAGE_SCOPE;
export const INERT_SCOPE = `${EDIT_PAGE_SCOPE}, .section-tabs`;
// Things that act when pressed or typed into.
export const ACTING =
  "a, button, input, select, textarea, label, summary, [contenteditable='true'], [contenteditable='plaintext-only'], [role='button'], [role='link'], [role='switch'], [role='checkbox'], [role='menuitem'], [role='option'], [role='combobox'], [role='textbox'], [role='radio']";
// The editor's own controls drawn on the page.
export const EDIT_CHROME = [
  "[data-edit-chrome]",
  "[data-edit-input]",
  ".layout-mini-toolbar",
  ".layout-line-guides",
  ".layout-row-actions",
  ".layout-col-labels",
  ".layout-divider",
  ".layout-add-here",
  ".layout-grid-cell",
  ".layout-add-menu",
  ".layout-delete",
  ".layout-box-remove",
  ".layout-toolbar",
  ".layout-card-grid-toolbar",
  ".layout-picker",
  ".layout-grid-message",
  "[role='listbox']",
  ".column-resize-handle",
  ".live-copy-editor",
  "[role='tab']",
  "[role='dialog']",
  // The tabs' live-edit "Who sees this" button.
  ".nav-who-sees",
].join(", ");

// The control a page event would act on, or null when the event may go on.
export function actingTarget(target: EventTarget | null): HTMLElement | null {
  const element = target instanceof Element ? target : (target as Node | null)?.parentElement ?? null;
  if (!element || !element.closest(INERT_SCOPE)) return null;
  if (element.closest(EDIT_CHROME)) return null;
  return element.closest<HTMLElement>(ACTING);
}

// The selectable element around a control (a row item, a heading, a table),
// selected by Enter as a keyboard user would (Selectable handles it).
function selectAround(control: HTMLElement) {
  const inner = control.closest<HTMLElement>("[data-selectable]");
  if (inner) {
    inner.focus();
    inner.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    return;
  }
  // A block or box frame selects when it takes focus (Enter would pick it up).
  control.closest<HTMLElement>("[data-grid-key][data-slot-key]")?.focus();
}

// Installs the guard; returns its removal.
export function guardPage(doc: Document = document): () => void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  // A press keeps selecting (no stopPropagation: the element's own handler
  // selects), but a control gets neither focus nor its own pointer action:
  // Radix triggers skip a press whose default was prevented.
  const press = (event: PointerEvent | MouseEvent) => {
    if (actingTarget(event.target)) event.preventDefault();
  };
  const click = (event: MouseEvent) => {
    if (actingTarget(event.target)) stop(event);
  };
  const key = (event: KeyboardEvent) => {
    const control = actingTarget(event.target);
    if (!control) return;
    if (event.key === "Enter" || event.key === " ") {
      stop(event);
      selectAround(control);
      return;
    }
    // Typing never reaches a field on the page; Tab and the arrows still move.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) stop(event);
  };
  const input = (event: Event) => {
    if (actingTarget(event.target)) stop(event);
  };
  const options = { capture: true } as const;
  doc.addEventListener("pointerdown", press, options);
  doc.addEventListener("mousedown", press, options);
  doc.addEventListener("click", click, options);
  doc.addEventListener("auxclick", click, options);
  doc.addEventListener("keydown", key, options);
  doc.addEventListener("beforeinput", input, options);
  doc.addEventListener("submit", input, options);
  doc.addEventListener("change", input, options);
  return () => {
    doc.removeEventListener("pointerdown", press, options);
    doc.removeEventListener("mousedown", press, options);
    doc.removeEventListener("click", click, options);
    doc.removeEventListener("auxclick", click, options);
    doc.removeEventListener("keydown", key, options);
    doc.removeEventListener("beforeinput", input, options);
    doc.removeEventListener("submit", input, options);
    doc.removeEventListener("change", input, options);
  };
}
