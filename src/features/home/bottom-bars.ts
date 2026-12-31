import { useEffect, useState } from "react";

// Bars a page keeps along the bottom of the screen (the editors' phone Save
// bar, a drawer's or bottom sheet's buttons, the foot of the bar's own popup on
// a phone, anything marked data-bottom-bar): the action bar sits just above the
// one under it.
const BOTTOM_BARS = ".doc-phone-bar, .drawer-foot, .action-popup .app-dialog-actions, [data-bottom-bar]";
export const bottomBarRects = () =>
  [...document.querySelectorAll<HTMLElement>(BOTTOM_BARS)].map((element) => element.getBoundingClientRect()).filter((rect) => rect.height);

// Runs `measure` once a frame while the page changes in a way that can move a
// bottom bar; returns what stops it.
export function watchBottomBars(measure: () => void): () => void {
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  };
  schedule();
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", schedule, true);
  // A drawer slides in after it is added: measure again once it stops.
  document.addEventListener("transitionend", schedule, true);
  document.addEventListener("animationend", schedule, true);
  // The action bar is put down, or moved with a key.
  document.addEventListener("pointerup", schedule, true);
  document.addEventListener("keyup", schedule, true);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    document.removeEventListener("transitionend", schedule, true);
    document.removeEventListener("animationend", schedule, true);
    document.removeEventListener("pointerup", schedule, true);
    document.removeEventListener("keyup", schedule, true);
    if (frame) cancelAnimationFrame(frame);
  };
}

// How far something resting at the bottom of the screen rises to clear the bar
// under it; with no `own` place, any bar there.
export function liftAbove(own?: DOMRect): number {
  const height = window.innerHeight;
  let lift = 0;
  for (const rect of bottomBarRects()) {
    // A bar whose bottom reaches the band the action bar sits in when
    // not lifted (16px above the edge), such as a form card's buttons.
    if (rect.bottom < height - 16 - (own?.height || 48) - 8) continue;
    // Only a bar under the action bar: overlapping it side to side.
    if (own && own.width && (rect.right <= own.left || rect.left >= own.right)) continue;
    lift = Math.max(lift, Math.ceil(height - rect.top));
  }
  return lift;
}

// The lift of the action bar where nobody has moved it.
export function useBottomBarLift(bar: React.RefObject<HTMLElement | null>) {
  const [lift, setLift] = useState(0);
  useEffect(() => watchBottomBars(() => setLift(liftAbove(bar.current?.firstElementChild?.getBoundingClientRect()))), [bar]);
  return lift;
}
