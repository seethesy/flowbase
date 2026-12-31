import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useCopy } from "../../app/copy";
import { scrollMotion } from "../../app/motion";
import { openCardOf } from "../../app/open-card";
import { CARD_ATTRIBUTE, CARD_OPENED_EVENT } from "../../app/live-edit/carousel/card-track";
import "./jump-links.css";

// A record page's jump links: one row of links under the page header, each
// to a section of the same page (not tabs; every section stays on the page).
// The row stays in view while the page scrolls, and the link of the section in
// view is marked (aria-current). On a phone the row scrolls sideways, a link
// opens its section's card in the carousel, and swiping to a card marks its
// link. Each section is a <JumpTarget> with the link's id, so a link always
// lands somewhere, even on an empty section.

export type JumpLink = { id: string; label: ReactNode };

// The section nearest the top of the screen (under the sticky row), or the
// first one before any has reached it. A section a link scrolled to sits a
// little below the row (.jump-target's scroll margin), so the line is lower.
// A section on a card that isn't the open one of its carousel isn't in view, and
// one on the open card sits under the carousel's dots.
const shownSection = (id: string) => {
  const element = document.getElementById(id);
  const card = element?.closest(`[${CARD_ATTRIBUTE}]`);
  return card && !card.hasAttribute("data-open") ? null : element;
};
const dotsOver = (element: Element) =>
  element.closest(".card-carousel")?.querySelector<HTMLElement>(".card-carousel__bar")?.offsetHeight ?? 0;
function sectionInView(ids: string[]): string {
  const line = (document.querySelector(".jump-links")?.getBoundingClientRect().bottom ?? 0) + 32;
  let current = ids.find(shownSection) ?? ids[0] ?? "";
  for (const id of ids) {
    const element = shownSection(id);
    if (element && element.getBoundingClientRect().top - dotsOver(element) <= line) current = id;
  }
  // At the very bottom the last section is the one being read.
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
    const shown = ids.filter(shownSection);
    return shown.at(-1) ?? current;
  }
  return current;
}

export function JumpLinks({ links, copyId }: { links: JumpLink[]; copyId: string }) {
  const label = useCopy(`${copyId}.label`, "Jump to a Section");
  const ids = links.map((link) => link.id);
  const key = ids.join(" ");
  const [active, setActive] = useState(ids[0] ?? "");
  // The section a link was clicked for stays marked while it is on screen,
  // even when the page can't scroll it up to the row (a short last section).
  const clicked = useRef<string | null>(null);
  useEffect(() => {
    const list = key.split(" ");
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = clicked.current ? document.getElementById(clicked.current)?.getBoundingClientRect() : undefined;
        if (clicked.current && box && box.top < window.innerHeight && box.bottom > 0) return setActive(clicked.current);
        clicked.current = null;
        setActive(sectionInView(list));
      });
    };
    // Scrolling by hand lets the marked link follow the page again.
    const release = () => { clicked.current = null; };
    // The card just swiped to, or opened by a dot, a link or an error.
    const opened = (event: Event) => {
      const card = (event.target as Element).querySelector(`[${CARD_ATTRIBUTE}="${CSS.escape(String((event as CustomEvent).detail))}"]`);
      const id = list.find((each) => card?.contains(document.getElementById(each)));
      if (!id) return update();
      clicked.current = id;
      setActive(id);
    };
    update();
    document.addEventListener(CARD_OPENED_EVENT, opened);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener(CARD_OPENED_EVENT, opened);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
    };
  }, [key]);
  const jump = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    // The app routes on the hash, so a link scrolls itself rather than
    // changing the address.
    event.preventDefault();
    const target = document.getElementById(id);
    if (!target) return;
    openCardOf(target);
    target.scrollIntoView({ behavior: scrollMotion(), block: "start" });
    target.focus({ preventScroll: true });
    clicked.current = id;
    setActive(id);
  };
  return (
    <nav className="jump-links" aria-label={label} data-copy-id={`${copyId}.label`}>
      <ul>
        {links.map((link) => (
          <li key={link.id}>
            <a href={`#${link.id}`} aria-current={active === link.id ? "location" : undefined} onClick={(event) => jump(event, link.id)}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// A section a jump link lands on, kept clear of the sticky row.
export function JumpTarget({ id, children }: { id: string; children: ReactNode }) {
  return <div id={id} className="jump-target" tabIndex={-1}>{children}</div>;
}
