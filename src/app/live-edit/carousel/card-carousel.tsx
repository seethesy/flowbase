import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "../../../components/ui/button";
import { useInPlaceholder } from "../../../components/shared/loading";
import { fillCopy, useCopy } from "../../copy";
import { shownDots } from "./card-groups";
import { CARD_ATTRIBUTE, CardTrack, type OpenedBy } from "./card-track";
import { keepOpenCard, openCardIds } from "./open-cards";
import "./card-carousel.css";

// A phone's carousel of cards: one card at a time, the edges of the ones before
// and after it on either side, dots and two buttons above. Going on from the
// last card comes round to the first. card-track.ts moves the cards; which cards
// share a carousel is card-groups.ts. With one card it is that card, plainly.

// `node` is the card as the page draws it; `name` names it until it shows a
// heading of its own.
export type CarouselCard = { id: string; name: string; node: ReactNode };

// How long a page may still be filling in after it opened.
const LOADING_MS = 4000;

// A card is announced by the heading it shows.
const headingOf = (slide: Element) => slide.querySelector("h1, h2, h3")?.textContent?.replace(/\s+/g, " ").trim();

export function CardCarousel({ pageKey, cards, place, places }: {
  pageKey: string;
  cards: CarouselCard[];
  // Which of the page's carousels this is, from 1, and how many there are.
  place: number;
  places: number;
}) {
  const ids = cards.map((card) => card.id);
  const key = ids.join(" ");
  const many = cards.length > 1;
  const inPlaceholder = useInPlaceholder();
  const track = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const strip = useRef<CardTrack | null>(null);
  // The card that was open when the page was left. It may still be loading, so
  // it opens when it arrives, unless the person has moved by then.
  const [wanted] = useState(() => openCardIds(pageKey));
  const chosen = useRef(false);
  // While the page fills in and nobody has touched it, its first card is open,
  // also when that one loads last or an Admin's arrangement arrives later.
  const [opening] = useState(() => ({ since: Date.now(), touched: false }));
  const [open, setOpen] = useState(() => wanted.find((id) => ids.includes(id)) ?? ids[0]);
  const [said, setSaid] = useState("");
  const [titles, setTitles] = useState<Record<string, string>>({});
  const latest = useRef<{ ids: string[]; title: (id: string) => string }>({ ids, title: () => "" });

  const words = {
    cards: useCopy("card-carousel.cards", "Cards"),
    group: useCopy("card-carousel.group", "Cards, Group {place} of {places}", { place, places }),
    strip: useCopy("card-carousel.strip", "Change Cards With the Arrow Keys"),
    dots: useCopy("card-carousel.dots", "Choose a Card"),
    previous: useCopy("card-carousel.previous", "Previous Card"),
    next: useCopy("card-carousel.next", "Next Card"),
    card: useCopy("card-carousel.card", "Card {place} of {places}: {title}"),
    dot: useCopy("card-carousel.dot", "Open Card {place} of {places}: {title}"),
  };
  const titled = (text: string, id: string) =>
    fillCopy(text, { place: ids.indexOf(id) + 1, places: ids.length, title: titles[id] ?? cards.find((card) => card.id === id)?.name ?? "" });
  latest.current = { ids, title: (id) => titled(words.card, id) };

  useLayoutEffect(() => {
    const opened = (id: string, by: OpenedBy) => {
      setOpen(id);
      if (by === "page") return;
      chosen.current = true;
      keepOpenCard(pageKey, latest.current.ids, id);
    };
    const made = new CardTrack(track.current!, rail.current!, edge.current, {
      open,
      onOpen: opened,
      onRest: () => setSaid(latest.current.title(made.open ?? "")),
    });
    strip.current = made;
    return () => made.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the strip is made once; sync tells it about the cards.
  }, []);
  useLayoutEffect(() => {
    const now = key ? key.split(" ") : [];
    strip.current!.sync(now);
    if (chosen.current) return;
    const loading = !opening.touched && Date.now() - opening.since < LOADING_MS;
    const first = wanted.find((id) => now.includes(id)) ?? (loading ? now[0] : undefined);
    if (first) strip.current!.jump(first, "page");
  }, [key, wanted, opening]);
  useEffect(() => {
    const touched = () => { opening.touched = true; };
    const ways = ["pointerdown", "touchstart", "wheel", "keydown"];
    for (const way of ways) window.addEventListener(way, touched, { passive: true, capture: true, once: true });
    return () => { for (const way of ways) window.removeEventListener(way, touched, { capture: true }); };
  }, [opening]);
  // A filter or tab kept in the address gives the page a new history entry.
  const entry = useLocation().key;
  useEffect(() => {
    if (chosen.current && strip.current?.open) keepOpenCard(pageKey, latest.current.ids, strip.current.open);
  }, [entry, pageKey]);
  // Headings load with their cards, so they are read after every draw.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every draw; it sets state only when a heading changed.
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const slide of rail.current!.children) {
      const id = slide.getAttribute(CARD_ATTRIBUTE);
      const heading = id && headingOf(slide);
      if (heading) next[id] = heading;
    }
    if (JSON.stringify(next) !== JSON.stringify(titles)) setTitles(next);
  });

  const arrows = (event: KeyboardEvent) => {
    const target = event.target as Element;
    // A card's own fields and lists use the arrows themselves.
    if (!many || (target !== track.current && !target.closest(".card-carousel__bar"))) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    strip.current!.step(event.key === "ArrowRight" ? 1 : -1);
  };
  // A tap on the edge of the card before or after opens it.
  const tap = (event: MouseEvent) => {
    if (!many || (event.target !== track.current && event.target !== rail.current)) return;
    const box = track.current!.getBoundingClientRect();
    strip.current!.step(event.clientX < box.left + box.width / 2 ? -1 : 1);
  };
  // The strip says which card is open once the draw is done; a card that has
  // just gone is not it.
  const shown = open !== undefined && ids.includes(open) ? open : ids[0];
  const slide = (card: CarouselCard) => (
    <div key={card.id} className="card-slide" {...{ [CARD_ATTRIBUTE]: card.id }}
      {...(many && { role: "group", "aria-roledescription": "slide", "aria-label": titled(words.card, card.id) })}>
      {card.node}
    </div>
  );
  return (
    <section className="card-carousel" data-single={many ? undefined : "true"} inert={inPlaceholder || undefined} onKeyDown={arrows}
      {...(many && { "data-card-carousel": place, role: "group", "aria-roledescription": "carousel", "aria-label": places > 1 ? words.group : words.cards })}>
      {many && (
        <div className="card-carousel__bar">
          <Button variant="outline" size="icon" className="card-carousel__step" aria-label={words.previous} title={words.previous} onClick={() => strip.current!.step(-1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </Button>
          <div className="card-carousel__dots" role="group" aria-label={words.dots}>
            {shownDots(ids.length, Math.max(0, ids.indexOf(shown))).map(({ index, size }) => (
              <button key={ids[index]} type="button" className="card-dot" data-size={size} aria-label={titled(words.dot, ids[index])}
                aria-current={ids[index] === shown ? "true" : undefined} onClick={() => strip.current!.show(ids[index])} />
            ))}
          </div>
          <Button variant="outline" size="icon" className="card-carousel__step" aria-label={words.next} title={words.next} onClick={() => strip.current!.step(1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </Button>
        </div>
      )}
      <div ref={track} className="card-track" onClick={tap} {...(many && { tabIndex: 0, role: "group", "aria-label": words.strip })}>
        <div ref={rail} className="card-rail">
          {cards.map(slide)}
          <div ref={edge} className="card-edge" aria-hidden="true" hidden={ids.length !== 2} />
        </div>
      </div>
      <p className="sr-only" role="status">{said}</p>
    </section>
  );
}
