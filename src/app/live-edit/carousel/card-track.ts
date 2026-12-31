import { reduceMotion, scrollMotion } from "../../motion";
import { openAfterChange, wrap } from "./card-groups";

// The moving part of a phone's card carousel (card-carousel.tsx draws it). It
// is a strip that scrolls sideways, so the browser itself tells a sideways
// swipe from a vertical one, lets a table in a card keep its swipe until its
// end, and snaps to a card.
//
// The strip is a long row of empty places, one card wide each, and starts in
// the middle of them. Every card is on the page once and stands in the place
// nearest to what is on screen that is its turn (places repeat the cards in
// order), so while the strip scrolls the cards that are out of view move round
// to the side the next ones come from. The scroll position is never corrected.
// With two cards the other one stands on one side at a time and an empty card
// edge on the other.
//
// The open card is the one in normal flow, so the strip is always exactly as
// tall as it. The others hang beside it, cut at that height, hidden from screen
// readers and out of the Tab order.
//
// It sets what changes while swiping straight on the elements (place, open,
// hidden), so opening a card for a link or an error is done when the call
// returns and the field in it can take the focus.

const PLACES = 1000;
const MIDDLE = PLACES / 2;
// Far from the middle, the strip goes back to it the next time it rests.
const FAR = 400;
const REST_MS = 160;
const HEIGHT_MS = 200;
// How far off its place, in cards, a card still counts as resting there.
const NEAR = 0.01;

export const CARD_ATTRIBUTE = "data-carousel-card";
// Sent by openCardOf (src/app/open-card.ts) from an element in a card.
export const OPEN_CARD_EVENT = "flowbase:open-card";
// Sent by the strip once another card is open.
export const CARD_OPENED_EVENT = "flowbase:card-opened";

export type OpenedBy = "person" | "page";
type Options = {
  open: string | undefined;
  onOpen: (id: string, by: OpenedBy) => void;
  // The strip has come to rest on a card it was moved to.
  onRest: () => void;
};
// Under what sticks to the top of the page, so much of an opened card at least
// has to be in view.
const IN_VIEW = 48;
const pixels = (length: string) => parseFloat(length) || 0;
// Where the page puts a carousel it scrolls to.
const underTop = (carousel: Element) =>
  pixels(getComputedStyle(document.documentElement).scrollPaddingTop) + pixels(getComputedStyle(carousel).scrollMarginTop);

export class CardTrack {
  open: string | undefined;
  private ids: string[] = [];
  private slides = new Map<string, HTMLElement>();
  // The place each card stands in, and the open one's.
  private places = new Map<string, number>();
  private at = 0;
  // The place a button, dot or key sent the strip to, until it gets there.
  private heading: number | null = null;
  private touching = false;
  private moved = false;
  private keyboard: boolean;
  private away = false;
  private width = 0;
  private restTimer = 0;
  private roomFrame = 0;
  private growing: Animation | undefined;
  private stops: (() => void)[] = [];

  constructor(private track: HTMLElement, private rail: HTMLElement, private edge: HTMLElement | null, private options: Options) {
    this.open = options.open;
    // On a touch screen cards out of view are only hidden from screen readers,
    // so the phone's find in page still finds what they say; with a keyboard
    // they also leave the Tab order.
    this.keyboard = !window.matchMedia?.("(pointer: coarse)").matches;
    const on = <E extends Event>(target: EventTarget, name: string, run: (event: E) => void, capture = false) => {
      target.addEventListener(name, run as EventListener, { passive: true, capture });
      this.stops.push(() => target.removeEventListener(name, run as EventListener, { capture }));
    };
    on(track, "scroll", () => this.scrolled());
    on(track, "touchstart", () => { this.touching = true; this.heading = null; });
    for (const name of ["touchend", "touchcancel"]) on<TouchEvent>(track, name, (event) => { this.touching = event.touches.length > 0; this.restSoon(); });
    on(track, "wheel", () => { this.heading = null; });
    on(track, OPEN_CARD_EVENT, (event) => {
      // Also when the card is open already: one that loads before it later
      // doesn't take its place then.
      const id = this.reveal(event.target as Element);
      if (id) this.options.onOpen(id, "person");
    });
    // Focus that lands in a card out of view (the phone keyboard's next arrow)
    // opens that card.
    on(track, "focusin", (event) => this.reveal(event.target as Element));
    // The browser's own find in page takes the focus from the window: what the
    // cards out of view say can be found then.
    on(window, "blur", () => { this.away = true; this.guard(); });
    on(window, "focus", () => { this.away = false; this.guard(); });
    on<KeyboardEvent>(window, "keydown", (event) => { if (event.key === "Tab") { this.keyboard = true; this.guard(); } }, true);
    for (const name of ["click", "focusin", "focusout", "pointerover", "keyup"]) on(track, name, () => this.makeRoomSoon());
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => { if (this.track.offsetWidth !== this.width) this.settle(); });
      observer.observe(track);
      this.stops.push(() => observer.disconnect());
    }
  }

  stop() {
    window.clearTimeout(this.restTimer);
    cancelAnimationFrame(this.roomFrame);
    for (const stop of this.stops) stop();
  }

  // The cards as they are drawn now. Another card arriving or leaving never
  // changes which one is open; when the open one has gone the next one opens.
  sync(ids: string[]) {
    const slides = new Map([...this.rail.children].flatMap((slide) => {
      const id = slide.getAttribute(CARD_ATTRIBUTE);
      return id && slide instanceof HTMLElement ? [[id, slide] as const] : [];
    }));
    const same = ids.length === this.ids.length && ids.every((id, index) => id === this.ids[index] && slides.get(id) === this.slides.get(id));
    if (same) return;
    const before = this.open;
    this.open = before === undefined ? ids[0] : openAfterChange(this.ids.length ? this.ids : ids, ids, before);
    this.ids = ids;
    this.slides = slides;
    this.places.clear();
    this.heading = null;
    // A card alone has no strip to stand on.
    if (ids.length < 2) this.at = 0;
    else if (!this.at) this.at = MIDDLE;
    this.draw();
    this.settle();
    if (this.open !== undefined && this.open !== before) this.changed("page");
  }

  // The next (1) or previous (-1) card.
  step(steps: 1 | -1) {
    if (this.open === undefined || this.ids.length < 2) return;
    this.go(this.ids[wrap(this.ids.indexOf(this.open), steps, this.ids.length)], steps, true, "person");
  }
  // Slides to a card.
  show(id: string) {
    this.go(id, this.stepsTo(id), true, "person");
  }
  // Opens a card at once: the one that was open before the page was left, or
  // the one an element is in.
  jump(id: string, by: OpenedBy) {
    this.go(id, this.stepsTo(id), false, by);
  }
  // Opens the card an element is in and gives its id.
  reveal(element: Element): string | undefined {
    for (let slide = element.closest(`[${CARD_ATTRIBUTE}]`); slide; slide = slide.parentElement?.closest(`[${CARD_ATTRIBUTE}]`) ?? null) {
      const id = slide.getAttribute(CARD_ATTRIBUTE)!;
      if (this.slides.get(id) !== slide) continue;
      this.jump(id, "person");
      return id;
    }
  }

  // A card stands on the side it is nearest to, so that is the way to it.
  private stepsTo(id: string) {
    return this.open === undefined || !this.ids.includes(id) ? 0 : this.places.get(id)! - this.at;
  }
  private go(id: string, steps: number, slide: boolean, by: OpenedBy) {
    if (!steps) return;
    const target = this.at + steps;
    this.places.set(id, target);
    this.openAt(id, target, by, slide);
    const left = target * this.pitch();
    this.heading = slide && !reduceMotion() ? target : null;
    if (typeof this.track.scrollTo === "function") this.track.scrollTo({ left, behavior: slide ? scrollMotion() : "instant" });
    else this.track.scrollLeft = left;
    if (this.heading === null) this.place(target);
    this.restSoon();
  }

  private pitch() {
    const gap = parseFloat(getComputedStyle(this.track).getPropertyValue("--card-gap")) || 12;
    return this.rail.getBoundingClientRect().width + gap;
  }

  private scrolled() {
    // Only the page scrolls up and down.
    if (this.track.scrollTop) this.track.scrollTop = 0;
    if (this.ids.length < 2) return;
    // Resized under the strip: its cards are wider or narrower, not moved.
    if (this.track.offsetWidth !== this.width) return this.settle();
    const position = this.track.scrollLeft / this.pitch();
    this.place(position);
    if (this.heading !== null && Math.abs(position - this.heading) < NEAR) this.heading = null;
    if (this.heading === null) {
      const nearest = Math.round(position);
      if (nearest !== this.at) {
        this.openAt(this.ids[wrap(this.ids.indexOf(this.open!), nearest - this.at, this.ids.length)], nearest, "person");
      }
    }
    this.restSoon();
  }

  // A card opened at once is at its full height at once, so the page can scroll
  // to what is in it.
  private openAt(id: string, at: number, by: OpenedBy, slide = true) {
    const height = this.track.offsetHeight;
    this.growing?.cancel();
    this.at = at;
    if (id === this.open) return;
    this.open = id;
    if (by === "person") this.moved = true;
    this.draw();
    this.makeRoom();
    const next = this.track.offsetHeight;
    if (slide && next !== height && !reduceMotion()) this.growing = this.track.animate?.([{ height: `${height}px` }, { height: `${next}px` }], { duration: HEIGHT_MS, easing: "ease-out" });
    this.changed(by);
  }

  private changed(by: OpenedBy) {
    this.options.onOpen(this.open!, by);
    this.track.dispatchEvent(new CustomEvent(CARD_OPENED_EVENT, { bubbles: true, detail: this.open }));
  }

  // Every card in the place nearest to the position on screen that is its turn.
  // A card half way round either side stays where it stands.
  private place(position: number) {
    const count = this.ids.length;
    const open = this.ids.indexOf(this.open!);
    this.ids.forEach((id, index) => {
      const standing = this.places.get(id);
      if (standing !== undefined && Math.abs(standing - position) <= count / 2 + NEAR) return;
      const turn = this.at + index - open;
      this.places.set(id, turn + count * Math.round((position - turn) / count));
    });
    for (const [id, slide] of this.slides) slide.style.setProperty("--card-at", String(this.places.get(id) ?? this.at));
    if (this.edge && count === 2) {
      const taken = this.ids.map((id) => this.places.get(id)!);
      this.edge.style.setProperty("--card-at", String(position > (taken[0] + taken[1]) / 2 ? Math.max(...taken) + 1 : Math.min(...taken) - 1));
    }
  }

  private draw() {
    if (this.open !== undefined) this.places.set(this.open, this.at);
    this.place(this.ids.length < 2 ? this.at : this.track.scrollLeft / this.pitch() || this.at);
    for (const [id, slide] of this.slides) {
      const open = id === this.open;
      slide.toggleAttribute("data-open", open);
      if (open) slide.removeAttribute("aria-hidden");
      else slide.setAttribute("aria-hidden", "true");
    }
    this.guard();
  }

  // A field in a card that has gone out of view lets go of the focus, so a
  // phone's keyboard closes and the action bar comes back.
  private letGo() {
    const field = document.activeElement;
    const slide = field?.closest(`[${CARD_ATTRIBUTE}]`);
    if (slide && this.slides.get(slide.getAttribute(CARD_ATTRIBUTE)!) === slide && !slide.hasAttribute("data-open")) (field as HTMLElement).blur();
  }

  private guard() {
    if (this.keyboard && !this.away) this.letGo();
    for (const [id, slide] of this.slides) slide.toggleAttribute("inert", this.keyboard && !this.away && id !== this.open);
  }

  // The strip on the open card's place: when it is first drawn, resized or its
  // cards change.
  private settle() {
    const page = this.track.closest("main")?.getBoundingClientRect();
    const box = this.track.parentElement?.getBoundingClientRect();
    // The strip reaches the edges of the screen, so the cards beside the open
    // one show there.
    if (page && box?.width) this.track.style.setProperty("--page-side", `${Math.max(0, Math.min(box.left - page.left, page.right - box.right))}px`);
    this.width = this.track.offsetWidth;
    if (this.touching || this.heading !== null) return;
    this.track.scrollLeft = this.ids.length < 2 ? 0 : this.at * this.pitch();
    if (this.ids.length > 1) this.place(this.at);
  }

  private restSoon() {
    window.clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(() => { if (!this.touching) this.rest(); }, REST_MS);
  }
  private rest() {
    this.heading = null;
    if (this.moved) {
      this.moved = false;
      this.options.onRest();
      // A short card opened from far down a tall one would be out of sight.
      const carousel = this.track.parentElement!;
      const box = carousel.getBoundingClientRect();
      if (box.height && box.bottom < underTop(carousel) + IN_VIEW) carousel.scrollIntoView({ block: "start", behavior: scrollMotion() });
    }
    this.letGo();
    if (this.ids.length < 2 || Math.abs(this.at - MIDDLE) < FAR) return;
    this.at -= Math.round((this.at - MIDDLE) / this.ids.length) * this.ids.length;
    this.places.clear();
    this.draw();
    this.settle();
  }

  // The strip cuts what is taller than the open card, so a hint or a small menu
  // that opens over the card's lower edge gets room for as long as it shows.
  private makeRoomSoon() {
    cancelAnimationFrame(this.roomFrame);
    this.roomFrame = requestAnimationFrame(() => this.makeRoom());
  }
  private makeRoom() {
    const over = this.rail.scrollHeight - this.rail.clientHeight;
    if (over > 1) this.track.style.setProperty("--card-room", `${over}px`);
    else this.track.style.removeProperty("--card-room");
  }
}
