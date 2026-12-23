import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useShortcutKeys } from "../../app/shortcuts";
import type { ShortcutId } from "../../../shared/shortcuts";

// The action bar's buttons (action-bar.tsx).

// Keeps focus and the selection where they are when a bar button is pressed.
export const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

// An icon button on the bar: its name in a small label on hover, on keyboard
// focus and on a long press, and as its accessible name.
// A disabled button stays focusable and keeps its label (which says why),
// but does nothing. With `onLongPress`, a long press does that instead of
// showing the label. `why`: the button can't be used now, and its label adds
// the reason under its name.
export function BarButton({ label, why, children, onPress, onLongPress, className, expanded, controls, disabled: off, shortcut, ...rest }: {
  label: string;
  why?: string;
  children: ReactNode;
  onPress: (byKeyboard: boolean) => void;
  onLongPress?: () => void;
  className?: string;
  expanded?: boolean;
  controls?: string;
  disabled?: boolean;
  // The keyboard shortcut that presses it, shown after its name on the label.
  shortcut?: ShortcutId;
  "data-bar-slot"?: string;
  "aria-haspopup"?: false;
}) {
  const disabled = off || Boolean(why);
  const reason = useId();
  const keys = useShortcutKeys(shortcut);
  const [pressed, setPressed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const longPressed = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    keepFocus(event);
    longPressed.current = false;
    if (event.pointerType !== "touch") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      longPressed.current = true;
      if (onLongPress) onLongPress();
      else setPressed(true);
    }, 500);
  };
  const end = () => {
    window.clearTimeout(timer.current);
    if (pressed) timer.current = window.setTimeout(() => setPressed(false), 1500);
  };
  return (
    <button
      type="button"
      className={`action-bar__button${className ? ` ${className}` : ""}`}
      data-bar-button=""
      data-shortcut={shortcut}
      data-show-label={pressed ? "" : undefined}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-haspopup={expanded === undefined ? undefined : "menu"}
      aria-disabled={disabled || undefined}
      aria-describedby={why ? reason : undefined}
      onPointerDown={start}
      onMouseDown={keepFocus}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
      onContextMenu={(event) => {
        if (longPressed.current) event.preventDefault();
      }}
      onClick={(event) => {
        // A long press shows the label; it doesn't press the button.
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (!disabled) onPress(event.detail === 0);
      }}
      {...rest}
    >
      {children}
      <span className="action-bar__label" aria-hidden="true">{keys ? `${label} (${keys})` : label}{why && <small id={reason}>{why}</small>}</span>
    </button>
  );
}

