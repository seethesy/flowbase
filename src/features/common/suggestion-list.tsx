import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";

// The list under a text box that suggests as you type, in the look of the app's
// dropdown list. It is drawn above the page, so no card clips it: right under
// the box, or above it when there is more room there, always inside the window.
// The box keeps the focus and owns the options; this draws, places and closes
// the list. Escape closes only the list.

const ROOM_BELOW = 200;

export function SuggestionList({ box, id, label, className, maxHeight: tallest = 300, onClose, children }: {
  box: RefObject<HTMLElement | null>;
  id: string;
  label: string;
  className?: string;
  maxHeight?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", visibility: "hidden" });
  useLayoutEffect(() => {
    const placeList = () => {
      const rect = box.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < ROOM_BELOW && above > below;
      const width = Math.max(rect.width, 240);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const maxHeight = Math.max(120, Math.min(tallest, up ? above : below));
      setStyle(up
        ? { position: "fixed", bottom: window.innerHeight - rect.top + 4, left, width, maxHeight }
        : { position: "fixed", top: rect.bottom + 4, left, width, maxHeight });
    };
    placeList();
    window.addEventListener("resize", placeList);
    window.addEventListener("scroll", placeList, true);
    return () => {
      window.removeEventListener("resize", placeList);
      window.removeEventListener("scroll", placeList, true);
    };
  }, [box, tallest]);

  // A dialog around the box listens for Esc in the capture phase on the
  // document, so the list takes it first, on the window (as the app's Dropdown
  // does).
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onClose]);

  return createPortal(
    // A press inside the list leaves the focus in the box.
    <div className={clsx("fb-select-list fb-select-list--field", className)} style={style} onMouseDown={(event) => event.preventDefault()}>
      <div id={id} role="listbox" aria-label={label}>{children}</div>
    </div>,
    portalHost(box.current),
  );
}

// Inside a modal dialog the list renders in the dialog, so its focus trap and
// outside-click handling treat the list as part of it; elsewhere in <body>.
function portalHost(box: HTMLElement | null): HTMLElement {
  return (box?.closest('[role="dialog"], [role="alertdialog"]') as HTMLElement | null) ?? document.body;
}
