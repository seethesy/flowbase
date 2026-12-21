import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useCopy } from "../../app/copy";
import "./jump-links.css";

// A record page's jump links: one row of links under the page header, each
// to a section of the same page (not tabs; every section stays on the page).
// The row stays in view while the page scrolls, and the link of the section in
// view is marked (aria-current). On a phone the row scrolls sideways. Each
// section is a <JumpTarget> with the link's id, so a link always lands
// somewhere, even on an empty section.

export type JumpLink = { id: string; label: ReactNode };

// The section nearest the top of the screen (under the sticky row), or the
// first one before any has reached it. A section a link scrolled to sits a
// little below the row (.jump-target's scroll margin), so the line is lower.
function sectionInView(ids: string[]): string {
  const line = (document.querySelector(".jump-links")?.getBoundingClientRect().bottom ?? 0) + 32;
  let current = ids[0] ?? "";
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element && element.getBoundingClientRect().top <= line) current = id;
  }
  // At the very bottom the last section is the one being read.
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
    const shown = ids.filter((id) => document.getElementById(id));
    return shown.at(-1) ?? current;
  }
  return current;
}

export function JumpLinks({ links, copyId }: { links: JumpLink[]; copyId: string }) {
  const label = useCopy(`${copyId}.label`, "Jump to a section");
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
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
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
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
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
