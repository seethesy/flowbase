// The boxes people type text in: a text box, a multi-line box and the rich-text
// editor. A check box, a slider or a select list's button isn't one.

const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);
export const typedInput = (input: HTMLInputElement) => !NOT_TYPED.has(input.type);
export const textEditorAt = (target: Element) => target.closest<HTMLElement>("[contenteditable]:not([contenteditable='false'])");

// The box `target` is, or is inside of; null for anything else and for a box
// that can only be read.
export function textFieldAt(target: EventTarget | null): HTMLElement | null {
  if (target instanceof HTMLInputElement) return typedInput(target) && !target.readOnly ? target : null;
  if (target instanceof HTMLTextAreaElement) return target.readOnly ? null : target;
  return target instanceof Element ? textEditorAt(target) : null;
}

// Which part of the box's text is selected, as a mark to compare; "" for none.
export function selectionMark(field: HTMLElement): string {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    const { selectionStart: from, selectionEnd: to } = field;
    return from !== null && to !== null && to > from ? `${from}-${to}` : "";
  }
  const selection = window.getSelection();
  return selection && !selection.isCollapsed && field.contains(selection.anchorNode) ? selection.toString() : "";
}
