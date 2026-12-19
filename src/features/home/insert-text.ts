import type { Editor } from "@tiptap/core";

// Where Dictate's text goes: the field that had focus when Dictate was
// pressed (a text box, a multi-line box or the rich-text editor), with its
// cursor, so Insert can put the text there later as a normal edit.

export type TextTarget =
  | { kind: "input"; element: HTMLInputElement | HTMLTextAreaElement; start: number; end: number; name: string }
  | { kind: "rich"; element: HTMLElement; editor: Editor; name: string };

const TEXT_INPUTS = new Set(["text", "search", ""]);
const writable = (element: HTMLInputElement | HTMLTextAreaElement) => !element.disabled && !element.readOnly;

// The TipTap editor behind a rich-text box: TipTap sets it on the editor's
// own element.
const editorOf = (element: Element | null): Editor | undefined => {
  const dom = element?.closest(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
  return dom?.editor && dom.editor.isEditable ? dom.editor : undefined;
};

const cut = (text: string) => {
  const clean = text.replace(/\s+/g, " ").replace(/[*:]\s*$/, "").trim();
  return clean.length > 40 ? `${clean.slice(0, 39)}…` : clean;
};

// The field's name as people see it: its accessible label, its <label>,
// else its placeholder. Empty when it has none.
export function fieldName(element: HTMLElement): string {
  const own = element.getAttribute("aria-label");
  if (own?.trim()) return cut(own);
  const ids = element.getAttribute("aria-labelledby");
  if (ids) {
    const text = ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    if (text.trim()) return cut(text);
  }
  const labels = (element as HTMLInputElement).labels;
  const label = labels?.[0] ?? element.closest("label");
  if (label) {
    // The label's own words, without the field's value or any hint inside it.
    const copy = label.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("input, textarea, select, button, [role='tooltip']").forEach((node) => node.remove());
    if (copy.textContent?.trim()) return cut(copy.textContent);
  }
  const placeholder = element.getAttribute("placeholder");
  return placeholder?.trim() ? cut(placeholder) : "";
}

// The insertable field `element` is in, with its cursor, or null.
export function textTarget(element: Element | null): TextTarget | null {
  if (!element || element.closest("[data-action-bar]")) return null;
  if (element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && TEXT_INPUTS.has(element.getAttribute("type")?.toLowerCase() ?? ""))) {
    if (!writable(element)) return null;
    const start = element.selectionStart ?? element.value.length;
    return { kind: "input", element, start, end: element.selectionEnd ?? start, name: fieldName(element) };
  }
  const editor = editorOf(element);
  if (editor) {
    const dom = editor.view.dom as HTMLElement;
    return { kind: "rich", element: dom, editor, name: fieldName(dom) };
  }
  return null;
}

// The field the person is in. Pressing a bar button with the mouse leaves
// focus in the field; a keyboard user has tabbed to the bar, so the field
// they left is used.
let lastField: Element | null = null;
if (typeof document !== "undefined")
  document.addEventListener("focusin", (event) => {
    const target = event.target as Element | null;
    if (target?.closest?.("[data-action-bar]")) return;
    lastField = textTarget(target) ? target : null;
  }, true);

export function currentTarget(): TextTarget | null {
  const active = document.activeElement;
  if (active?.closest("[data-action-bar]")) return lastField?.isConnected ? textTarget(lastField) : null;
  return textTarget(active);
}

// A space between the text and a word right before or after the cursor.
const spaced = (before: string, text: string, after: string) => {
  const lead = before && !/\s$/.test(before) && !/^\s/.test(text) ? " " : "";
  const tail = after && /^\w/.test(after) && !/\s$/.test(text) ? " " : "";
  return `${lead}${text}${tail}`;
};

// Puts the text at the field's cursor as if typed: undo works and the form
// sees a change. Saves nothing itself. false when the field is gone.
export function insertText(target: TextTarget, text: string): boolean {
  if (!target.element.isConnected) return false;
  if (target.kind === "rich") {
    const { editor } = target;
    if (editor.isDestroyed) return false;
    const { from, to } = editor.state.selection;
    const before = editor.state.doc.textBetween(Math.max(0, from - 1), from, " ", " ");
    const after = editor.state.doc.textBetween(to, Math.min(editor.state.doc.content.size, to + 1), " ", " ");
    // Typed text takes the marks at the cursor; the formatting around it stays.
    return editor.chain().focus().command(({ tr }) => {
      tr.insertText(spaced(before, text.replace(/\s*\n+\s*/g, " "), after));
      return true;
    }).run();
  }
  const { element } = target;
  const value = element.value;
  const start = Math.min(target.start, value.length);
  const end = Math.min(Math.max(target.end, start), value.length);
  const words = element instanceof HTMLInputElement ? text.replace(/\s*\n+\s*/g, " ") : text;
  const insert = spaced(value.slice(0, start), words, value.slice(end));
  element.focus();
  element.setSelectionRange(start, end);
  // insertText keeps the browser's undo; where it isn't supported, set the
  // value and tell the form it changed.
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, insert) && element.value !== value) return true;
  element.setRangeText(insert, start, end, "end");
  element.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}
