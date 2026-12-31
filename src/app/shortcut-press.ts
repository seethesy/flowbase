import { useEffect, useRef } from "react";
import type { ShortcutId } from "../../shared/shortcuts";

// A shortcut presses the button on screen that does the same thing, so it can
// do nothing the person couldn't do by hand: a button carries its shortcut in
// data-shortcut (Button's `shortcut`), and one that is missing, hidden or
// disabled leaves the keys without effect.

// The open dialog or drawer on top, or null.
export const topDialog = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>("[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open'], .beo-layout-editor")].at(-1) ?? null;

export const isShown = (element: HTMLElement) => element.checkVisibility?.({ visibilityProperty: true }) ?? true;
const pressable = (button: HTMLElement) =>
  !(button as HTMLButtonElement).disabled && button.getAttribute("aria-disabled") !== "true" && isShown(button);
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

// What a shortcut does where there is no one button to press: a part of the
// page answers to it while it is drawn.
export type Answer = { run: (() => void) | null };
export function useAnswer(shortcut: Answer, run: (() => void) | null) {
  const latest = useRef(run);
  latest.current = run;
  const ready = run !== null;
  useEffect(() => {
    if (!ready) return;
    const answer = () => latest.current?.();
    shortcut.run = answer;
    return () => {
      if (shortcut.run === answer) shortcut.run = null;
    };
  }, [shortcut, ready]);
}

// The page editor keeps Save and keep editing in a menu: while it has changes
// it can save, Save does this.
const editorSave: Answer = { run: null };
export const useEditorSave = (save: (() => void) | null) => useAnswer(editorSave, save);
export const saveEditor = () => editorSave.run?.();

// The bar of quick actions on screen, the action bar or the page editor's, opens
// or closes itself (src/components/shared/bar-shortcut.ts).
const barToggle: Answer = { run: null };
export const useBarToggle = (toggle: () => void) => useAnswer(barToggle, toggle);
export const toggleBar = () => barToggle.run?.();
