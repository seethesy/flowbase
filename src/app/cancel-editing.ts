import { useEffect, useRef } from "react";
import { discardChanges } from "../components/shared/dialog";
import { isShown, topDialog, useAnswer, type Answer } from "./shortcut-press";

// Escape cancels editing: it presses the Cancel button of what is being edited,
// marked with the "cancel-editing" shortcut, so it leaves at once or asks first
// as that button does. One press does one thing, from the inside out: a menu, a
// list, a popover, a dialog or a selection that takes the key marks it handled
// (preventDefault) and nothing is cancelled; then a table cell gets back the
// text it had; then the form or card the person is in is cancelled, and last
// the page. Mounted once by the app shell (shortcut-actions.tsx).

// A screen that is left rather than cancelled, with no Cancel button to press
// (the BEO and proposal editors): Escape does this while it is being edited.
const leaveEditor: Answer = { run: null };
export const useCancelEditing = (cancel: (() => void) | null) => useAnswer(leaveEditor, cancel);

const FIELD = "input, textarea, select, [contenteditable='true'], [role='combobox']";
const CELL = "td, [role='cell'], [role='gridcell']";
const SEARCH = "[type='search'], [role='searchbox'], .search-input";
type TextField = HTMLInputElement | HTMLTextAreaElement;
// The field the keyboard is in, with what it held on arrival.
type Entered = { field: TextField; value: string } | null;
const typedIn = (entered: Entered, target: Element): entered is NonNullable<Entered> =>
  entered !== null && entered.field === target && entered.field.value !== entered.value;

// What a form's own Cancel covers: the nearest element around it with a field.
// A card's covers the card, and any other the whole page.
const isForm = (button: HTMLElement) => button.dataset.drops !== undefined;
function areaOf(button: HTMLElement): HTMLElement | null {
  if (!isForm(button)) return button.closest<HTMLElement>(".panel");
  let area = button.parentElement;
  while (area && !area.querySelector(FIELD)) area = area.parentElement;
  return area;
}

// The Cancel button Escape presses: of the innermost form or card the person is
// in, else the page's, else the only one there is. Two open forms with the
// person in neither cancel nothing.
function cancelButton(target: Element): HTMLElement | null {
  const buttons = [...(document.querySelector(".editor-top-bar") ?? document).querySelectorAll<HTMLButtonElement>("[data-shortcut='cancel-editing']")]
    .filter((button) => !button.disabled && isShown(button));
  const found = buttons.map((button) => ({ button, area: areaOf(button) }));
  const around = found.filter(({ area }) => area?.contains(target));
  if (around.length) return around.reduce((inner, one) => (inner.area!.contains(one.area) ? one : inner)).button;
  return found.find(({ area }) => !area)?.button ?? (found.length === 1 && !leaveEditor.run ? found[0].button : null);
}

// Puts back what a table's field held when the person came to it, as typing it
// would; false when it holds that already.
function restoreCell(entered: Entered, target: Element): boolean {
  if (!typedIn(entered, target) || !target.closest(CELL)) return false;
  const kind = entered.field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(entered.field, entered.value);
  entered.field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

export function useEscapeCancels() {
  const entered = useRef<Entered>(null);
  // Fields that were typed in or changed: a form's own Cancel drops them without
  // a question, so a key pressed by accident asks first.
  const changed = useRef(new WeakSet<EventTarget>());
  useEffect(() => {
    const enter = ({ target }: FocusEvent) => {
      const field = target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !["checkbox", "radio", "file"].includes(target.type)) ? target : null;
      entered.current = field && { field, value: field.value };
    };
    const change = (event: Event) => { if (event.target) changed.current.add(event.target); };
    const cancel = async (button: HTMLElement) => {
      const area = isForm(button) ? areaOf(button) : null;
      const typed = [...(area?.querySelectorAll(FIELD) ?? [])].some((field) => changed.current.has(field));
      if (!typed || await discardChanges()) button.click();
    };
    const key = (event: KeyboardEvent) => {
      // While text is composed, Escape is the composition's.
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (topDialog() || target.closest(SEARCH)) return;
      const button = cancelButton(target);
      if (!button && !leaveEditor.run) return;
      event.preventDefault();
      if (restoreCell(entered.current, target)) return;
      if (button) void cancel(button);
      else {
        // A field that saves as it is left saves first, as on a press of Back.
        if (typedIn(entered.current, target)) entered.current.field.blur();
        leaveEditor.run?.();
      }
    };
    document.addEventListener("focusin", enter);
    document.addEventListener("input", change, true);
    document.addEventListener("change", change, true);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("focusin", enter);
      document.removeEventListener("input", change, true);
      document.removeEventListener("change", change, true);
      window.removeEventListener("keydown", key);
    };
  }, []);
}
