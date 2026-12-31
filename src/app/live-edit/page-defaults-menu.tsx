import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { GridHandle } from "./editor-context";

// The top bar's "Page defaults ⌄" and the panel it opens (loaded
// when first opened, so it stays out of the first-load chunk). Edit chrome:
// its wording isn't wrapped in <T>.
const PageDefaultsPanel = lazy(() => import("./page-defaults-panel"));

export function PageDefaultsMenu({ grid }: { grid: GridHandle | undefined }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && !root.current?.contains(target) && !target.closest("[role='dialog'], .fb-select-menu, [data-floating-popover]")) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="editor-page-defaults">
      <button type="button" className="editor-top-button" disabled={!grid} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        Page Defaults ⌄
      </button>
      {open && grid && (
        <Suspense fallback={null}>
          <PageDefaultsPanel grid={grid} />
        </Suspense>
      )}
    </div>
  );
}

