import { useEffect } from "react";
import { textFieldAt } from "../../app/text-field";
import { bottomBarRects } from "../../features/home/bottom-bars";
import { usePhone } from "../shared/use-phone";

// On a phone a text field that gets the focus is moved clear of what covers the
// ends of the screen: the keyboard, the top bar and the rows that stick under
// it, and a page's own bottom bar. The browser scrolls a field into its window
// but doesn't know of the bars drawn over it.

type Span = { top: number; bottom: number };
const GAP = 8;
// After the keyboard has slid in and the press that gave the focus is over.
const SETTLE_MS = 300;

// How far to scroll so that the field is inside the room: down when positive.
// A field taller than the room stays: the browser keeps the cursor in view.
export function shiftIntoRoom(field: Span, room: Span): number {
  if (field.bottom - field.top + 2 * GAP > room.bottom - room.top) return 0;
  if (field.bottom + GAP > room.bottom) return Math.ceil(field.bottom + GAP - room.bottom);
  if (field.top - GAP < room.top) return Math.floor(field.top - GAP - room.top);
  return 0;
}

// The box around the field that scrolls up and down, when it isn't the page.
function scrollBox(field: HTMLElement): HTMLElement | null {
  for (let box = field.parentElement; box && box !== document.body; box = box.parentElement)
    if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  return null;
}

// The top bar and what is stuck right under it.
const STUCK = ".top-header, .jump-links, .doc-phone-chips";
const underTop = () => [...document.querySelectorAll(STUCK)].map((element) => element.getBoundingClientRect())
  .reduce((edge, rect) => (rect.height && rect.top <= edge + 1 && rect.bottom > edge ? rect.bottom : edge), 0);

function reveal(field: HTMLElement) {
  if (!field.isConnected) return;
  const view = window.visualViewport;
  // Zoomed in, the person looks where they want to.
  if (view && view.scale > 1.01) return;
  const shown: Span = view ? { top: view.offsetTop, bottom: view.offsetTop + view.height } : { top: 0, bottom: window.innerHeight };
  const box = scrollBox(field);
  // In a dialog that doesn't scroll there is nothing to move.
  if (!box && field.closest("[role='dialog'], [role='alertdialog']")) return;
  const around: Span = box ? box.getBoundingClientRect() : { top: underTop(), bottom: Math.min(window.innerHeight, ...bottomBarRects().map((rect) => rect.top)) };
  const shift = shiftIntoRoom(field.getBoundingClientRect(), { top: Math.max(shown.top, around.top), bottom: Math.min(shown.bottom, around.bottom) });
  if (shift) (box ?? window).scrollBy({ top: shift });
}

export function useFieldInView() {
  const phone = usePhone();
  useEffect(() => {
    if (!phone) return;
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const field = textFieldAt(document.activeElement);
        if (field) reveal(field);
      }, SETTLE_MS);
    };
    const focused = (event: FocusEvent) => {
      if (textFieldAt(event.target)) later();
    };
    document.addEventListener("focusin", focused);
    // The keyboard comes, goes or changes its height.
    window.visualViewport?.addEventListener("resize", later);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", focused);
      window.visualViewport?.removeEventListener("resize", later);
    };
  }, [phone]);
}
