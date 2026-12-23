import { useEffect, useRef } from "react";
import type { ShortcutId } from "../../shared/shortcuts";

// A shortcut presses the button on screen that does the same thing, so it can
// do nothing the person couldn't do by hand: a button carries its shortcut in
// data-shortcut (Button's `shortcut`), and one that is missing, hidden or
// disabled leaves the keys without effect.

// The open dialog or drawer on top, or null.
export const topDialog = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>("[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open'], .beo-layout-editor")].at(-1) ?? null;

const pressable = (button: HTMLElement) =>
  !(button as HTMLButtonElement).disabled && button.getAttribute("aria-disabled") !== "true"
  && (button.checkVisibility?.({ visibilityProperty: true }) ?? true);
const buttonsFor = (id: ShortcutId, scope: ParentNode) =>
  [...scope.querySelectorAll<HTMLElement>(`[data-shortcut="${id}"]`)].filter(pressable);

export function pressShortcut(id: ShortcutId, scope: ParentNode = document): boolean {
  const button = buttonsFor(id, scope)[0];
  button?.click();
  return Boolean(button);
}

// The Save button of what is open: the only one that can be pressed, else the
// one of the form or card the person is in. Two open forms and no way to tell
// them apart saves neither. A dialog without a marked button saves with its
// only submit button.
function saveButton(scope: ParentNode, active: Element | null): HTMLElement | undefined {
  let found = buttonsFor("save", scope);
  if (scope !== document && !scope.querySelector("[data-shortcut='save']"))
    found = [...scope.querySelectorAll<HTMLElement>("button[type='submit']")].filter(pressable);
  if (found.length < 2) return found[0];
  return found.find((button) => (button as HTMLButtonElement).form?.contains(active) || button.closest("form, .panel")?.contains(active));
}

export function pressSave(): void {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const button = saveButton(topDialog() ?? document, active);
  if (!button) return;
  // A press by hand leaves the field first, and some fields take their value
  // then. The person goes on typing where they were unless the save moved them.
  active?.blur();
  window.setTimeout(() => {
    if (button.isConnected && pressable(button)) button.click();
    if (active?.isConnected && document.activeElement === document.body) active.focus({ preventScroll: true });
  });
}

// Puts the keyboard on the action bar: the button that Tab would reach (useRovingFocus), on a page or in the
// editor. The property, not the attribute: a bar nobody has used yet has none.
export const focusBar = () =>
  [...document.querySelectorAll<HTMLElement>("[data-action-bar] [data-bar-button], .edit-actions__main [data-bar-button]")]
    .find((button) => button.tabIndex === 0)?.focus();

// The page editor keeps Save and keep editing in a menu, so there is no button
// to press: while it has changes it can save, Save does this.
let editorSave: (() => void) | null = null;
export function useEditorSave(save: (() => void) | null) {
  const latest = useRef(save);
  latest.current = save;
  const ready = save !== null;
  useEffect(() => {
    if (!ready) return;
    const run = () => latest.current?.();
    editorSave = run;
    return () => {
      if (editorSave === run) editorSave = null;
    };
  }, [ready]);
}
export const saveEditor = () => editorSave?.();
