import { useEffect, useRef, type FocusEvent, type RefObject } from "react";
import { isShown, topDialog, useBarToggle } from "../../app/shortcut-press";

// The quick actions shortcut on the bar it opens and closes: the action bar, or
// the page editor's Quick Actions. Opening puts the keyboard on the bar, and
// closing puts it back where it was before it came to the bar. A keyboard that
// was never on the bar stays where it is.
export function useBarShortcut(host: RefObject<HTMLElement | null>, { open, holding, show, hide }: {
  open: boolean;
  // A dialog the bar opened is on screen, so the keyboard is the bar's to put back.
  holding: boolean;
  show: () => void;
  // Closes the bar with everything it opened; false when the person kept it.
  hide: () => Promise<boolean> | void;
}) {
  // The body stands for no element having the focus.
  const from = useRef<HTMLElement | null>(null);
  const next = useRef<"bar" | "back" | null>(null);
  // After the dialogs that close with the bar let go of the focus.
  useEffect(() => {
    const to = next.current;
    next.current = null;
    if (!to) return;
    const buttons = [...(host.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    // The button that Tab would reach (useRovingFocus). The property, not the
    // attribute: a bar nobody has used yet has none.
    const target = to === "bar" ? buttons.find((button) => button.matches("[data-bar-button]") && button.tabIndex === 0)
      : from.current?.isConnected ? from.current : buttons[0];
    if (to === "back") from.current = null;
    const dialog = topDialog();
    if (!dialog || dialog.contains(target ?? null)) target?.focus({ preventScroll: true });
  }, [open, host]);
  const toggle = async () => {
    const bar = host.current;
    if (!bar || !isShown(bar)) return;
    const active = document.activeElement as HTMLElement | null;
    const onBar = bar.contains(active);
    if (!open) {
      // An open dialog keeps the keyboard.
      if (!topDialog()) {
        if (!onBar) from.current = active;
        next.current = "bar";
      }
      show();
      return;
    }
    next.current = onBar || holding ? "back" : null;
    if ((await hide()) === false) next.current = null;
  };
  useBarToggle(() => void toggle());
  return {
    onFocus: (event: FocusEvent) => {
      const before = event.relatedTarget;
      if (before instanceof HTMLElement && !host.current?.contains(before)) from.current = before;
    },
  };
}
