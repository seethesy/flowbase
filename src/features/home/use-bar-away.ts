import { useEffect, useState } from "react";
import { selectionMark, textFieldAt } from "../../app/text-field";
import { usePhone } from "../../components/shared/use-phone";

// On a phone the action bar steps aside while it would cover what the person is
// doing: while a text field has the focus, and while the page scrolls down. It
// also does while something is open over the page, which action-bar.css sees by
// itself. Each is only for as long as it lasts, and what the person chose (the
// bar minimized, moved or pinned) is untouched.
export type BarAway = "field" | "scroll";

export function useBarAway(): BarAway | undefined {
  const phone = usePhone();
  const typing = useTyping(phone);
  const down = useScrollingDown(phone);
  return typing ? "field" : down ? "scroll" : undefined;
}

// A text field outside the bar has the focus. Text the person has selected in it
// brings the bar back, so Taskify can take it; text the field selected by itself
// as it got the focus doesn't.
function useTyping(on: boolean): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!on) return;
    let field: HTMLElement | null = null;
    let own = "";
    let frame = 0;
    const read = () => {
      const mark = field ? selectionMark(field) : "";
      setTyping(Boolean(field) && (!mark || mark === own));
    };
    // A field that is taken off the page while it has the focus never says that
    // it lost it.
    const gone = new MutationObserver(() => {
      if (field && !field.isConnected) enter(null);
    });
    const enter = (next: HTMLElement | null) => {
      if (next === field) return;
      cancelAnimationFrame(frame);
      gone.disconnect();
      field = next;
      own = "";
      setTyping(Boolean(field));
      if (!field) return;
      gone.observe(document.body, { childList: true, subtree: true });
      frame = requestAnimationFrame(() => {
        if (field) own = selectionMark(field);
      });
    };
    const at = (target: EventTarget | null) =>
      target instanceof Element && target.closest("[data-action-bar]") ? null : textFieldAt(target);
    const focusIn = (event: FocusEvent) => enter(at(event.target));
    const focusOut = (event: FocusEvent) => {
      if (!event.relatedTarget) enter(null);
    };
    enter(at(document.activeElement));
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", focusOut);
    document.addEventListener("selectionchange", read);
    document.addEventListener("select", read, true);
    return () => {
      cancelAnimationFrame(frame);
      gone.disconnect();
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("focusout", focusOut);
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("select", read, true);
      setTyping(false);
    };
  }, [on]);
  return typing;
}

// How far down the page moves before the bar goes, and how long it rests before
// the bar is back. Moving up brings it back at once.
const DOWN_FROM = 8;
const REST_MS = 300;

function useScrollingDown(on: boolean): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!on) return;
    // Inside the page: a phone lets the page bounce past its ends.
    const place = () => Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
    let last = place();
    let moved = 0;
    let rest = 0;
    const still = () => {
      moved = 0;
      setDown(false);
    };
    const scrolled = () => {
      const now = place();
      moved = now > last ? moved + now - last : 0;
      if (now < last) setDown(false);
      else if (moved > DOWN_FROM) setDown(true);
      last = now;
      window.clearTimeout(rest);
      rest = window.setTimeout(still, REST_MS);
    };
    window.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      window.removeEventListener("scroll", scrolled);
      window.clearTimeout(rest);
      setDown(false);
    };
  }, [on]);
  return down;
}
