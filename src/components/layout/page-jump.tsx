import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useCopy } from "../../app/copy";
import { useBottomBarLift } from "../../features/home/action-bar";
import "./page-jump.css";

// Back to top and Jump to bottom: two round buttons at the bottom right of
// the page area, shown only on a page taller than two screens. Back to top
// shows once the person has scrolled down more than a screen, Jump to bottom
// while the end is more than a screen away. The window is what scrolls.

export type PageJumpShown = { top: boolean; bottom: boolean };

// Which buttons show, for the window's scroll position, its height and the
// page's full height.
export function pageJumpShown(scrollY: number, viewport: number, height: number): PageJumpShown {
  if (viewport <= 0 || height <= viewport * 2) return { top: false, bottom: false };
  return { top: scrollY > viewport, bottom: height - (scrollY + viewport) > viewport };
}

const reduceMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function usePageJumpShown() {
  const [shown, setShown] = useState<PageJumpShown>({ top: false, bottom: false });
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = pageJumpShown(window.scrollY, window.innerHeight, document.documentElement.scrollHeight);
      setShown((current) => (current.top === next.top && current.bottom === next.bottom ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // The page grows and shrinks as its data arrives and cards fold.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(document.body);
    const main = document.getElementById("main-content");
    if (main) observer?.observe(main);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return shown;
}

export function PageJump() {
  const shown = usePageJumpShown();
  const host = useRef<HTMLDivElement>(null);
  const topButton = useRef<HTMLButtonElement>(null);
  const bottomButton = useRef<HTMLButtonElement>(null);
  const lift = useBottomBarLift(host);
  const topLabel = useCopy("app-shell.page-jump.back-to-top", "Back to top");
  const bottomLabel = useCopy("app-shell.page-jump.jump-to-bottom", "Jump to bottom");
  // A pressed button that hides once the page gets there hands its focus to
  // the other one, so focus stays on the buttons and never jumps to the page.
  useEffect(() => {
    const active = document.activeElement;
    if (!shown.top && active === topButton.current && shown.bottom) bottomButton.current?.focus({ preventScroll: true });
    if (!shown.bottom && active === bottomButton.current && shown.top) topButton.current?.focus({ preventScroll: true });
  }, [shown.top, shown.bottom]);
  const jump = (top: number) => window.scrollTo({ top, behavior: reduceMotion() ? "auto" : "smooth" });
  return (
    <div ref={host} className="page-jump-host" style={{ "--page-jump-lift": `${lift}px` } as React.CSSProperties}>
      <div className="page-jump">
        <button ref={topButton} type="button" className={`page-jump__button page-jump__button--top${shown.top ? " is-shown" : ""}`}
          aria-label={topLabel} title={topLabel} aria-hidden={!shown.top} tabIndex={shown.top ? undefined : -1}
          onClick={() => jump(0)}>
          <ArrowUp size={20} aria-hidden="true" />
        </button>
        <button ref={bottomButton} type="button" className={`page-jump__button page-jump__button--bottom${shown.bottom ? " is-shown" : ""}`}
          aria-label={bottomLabel} title={bottomLabel} aria-hidden={!shown.bottom} tabIndex={shown.bottom ? undefined : -1}
          onClick={() => jump(document.documentElement.scrollHeight)}>
          <ArrowDown size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
