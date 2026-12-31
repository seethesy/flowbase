import { useEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { PHONE_QUERY } from "../components/shared/use-phone";
import { entryKey, holdScroll, writeBackState } from "./back-state";
import { OPEN_CARD_EVENT } from "./live-edit/carousel/card-track";
import { keptHere, LANDED } from "./live-edit/carousel/open-cards";

// On a phone a card can be out of view in its carousel, where it can't take the
// focus and scrolling to it shows nothing. Call this with an element before
// scrolling to it or focusing it: the card it is in is open when it returns.
// Anywhere else it does nothing.
export function openCardOf(element: Element | null | undefined) {
  element?.dispatchEvent(new CustomEvent(OPEN_CARD_EVENT, { bubbles: true }));
}

// Whether this visit's link to a part of the page was already followed: Back, the
// page's own Back link and a reload leave the page where the person left it.
const landing = (target: string) => `${LANDED}${target}`;
export const hasLanded = (target: string) => Boolean(keptHere(landing(target)));
export const setLanded = (target: string) => writeBackState(entryKey(), landing(target), true);

// How long a page may still be filling in after a link landed on it.
const LOADING_MS = 4000;
const onPhone = () => typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;

// A link to a part of a page (`target`, what the address says): opens the card
// `find` is in and scrolls to it. `find` runs once `ready` is set, until the part
// has loaded too, and again when `ready` changes. On a phone the page is held
// there while the cards above it load, until the person moves. Back and a reload
// of a page that was already landed on leave it where the person left it.
export function useLanding(target: string | null, ready: unknown, find: () => Element | null) {
  const { key } = useLocation();
  const navigation = useNavigationType();
  const latest = useRef(find);
  latest.current = find;
  const visit = useRef<{ key: string; target: string; done: boolean; since: number } | null>(null);
  useEffect(() => {
    if (!target || !ready) return;
    if (visit.current?.key !== key || visit.current.target !== target) {
      // A filter put in the address is still the same visit.
      const same = visit.current?.target === target && navigation === "REPLACE";
      visit.current = { key, target, done: same || hasLanded(target), since: 0 };
    }
    // Once it has been there a while, a change to the page leaves it alone.
    const here = visit.current;
    if (here.done || (here.since && Date.now() - here.since > LOADING_MS)) return;
    let section: Element | null = null;
    return holdScroll(() => {
      if (!section) {
        section = latest.current();
        if (!section) return;
        here.since ||= Date.now();
        setLanded(target);
        openCardOf(section);
      } else if (!onPhone()) return;
      section.scrollIntoView?.({ block: "start" });
    });
  }, [target, ready, key, navigation]);
}

// A `#` address names a part of the page by its id, or a card by its block's.
export function useHashLanding() {
  const { hash, key, pathname } = useLocation();
  useEffect(() => {
    const id = decodeURIComponent(hash.slice(1));
    if (!id || hasLanded(`#${id}`)) return;
    let landed: Element | null = null;
    return holdScroll(() => {
      const section = document.getElementById(id) ?? document.querySelector(`#main-content [data-block-id="${CSS.escape(id)}"]`);
      if (!section) return;
      if (section !== landed) {
        landed = section;
        setLanded(`#${id}`);
        openCardOf(section);
      }
      section.scrollIntoView?.({ block: "start" });
    });
  }, [hash, key, pathname]);
}
