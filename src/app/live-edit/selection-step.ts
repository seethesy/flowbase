// Selection goes from the outside in. On the page, the organizers
// are the elements drawn in a grid's cells (page blocks and an organizer's
// boxes, each a frame); the elements inside them are what Selectable draws (a
// heading, a field, a button, a filter bar, a table).
//
// A press inside an organizer that neither is nor holds the selection selects
// that organizer; once it is selected (or something inside it is), the next
// press selects the element under the pointer, one level in. So the first
// click on a field selects its Fields organizer, the second the field, and a
// click on another field of the same organizer selects that field at once.
// The same holds for an organizer inside another organizer's grid and in a
// cell's stack. The keyboard steps the same way: Enter on a selected organizer
// selects its first element, Tab and Shift+Tab move between its elements, and
// Esc steps back out (editor-shell.tsx).
//
// The boxes of a record page's field card (Event details) take a
// press at once: one press on a field box selects that box; a press on the
// card's frame or header selects the card.

// An element in a grid's cell (a page block or an organizer's box), not an empty cell.
export const ORGANIZER = "[data-grid-key][data-slot-key]:not([data-empty-cell])";
export const ELEMENT = "[data-selectable]";
export const DIRECT = "[data-select-direct='true']";
const MARKS = ["[data-selected='true']", "[data-grouped='true']"];
const SELECTED = MARKS.join(", ");
// The selection, or one of a multi-selection, inside an element.
const SELECTED_INSIDE = MARKS.flatMap((mark) => [`${ORGANIZER}${mark}`, `${ELEMENT}${mark}`]).join(", ");

// The organizers around a target, outermost first, then the innermost element
// inside the last of them (or around the target with no organizer at all).
export function pressChain(target: Element): HTMLElement[] {
  const chain: HTMLElement[] = [];
  for (let at = target.closest<HTMLElement>(ORGANIZER); at; at = at.parentElement?.closest<HTMLElement>(ORGANIZER) ?? null) chain.unshift(at);
  const inner = target.closest<HTMLElement>(ELEMENT);
  const last = chain[chain.length - 1];
  if (inner && (!last || last.contains(inner))) chain.push(inner);
  return chain;
}

// What a press on `target` selects: one level inside the deepest element of
// its chain that is, or holds, the selection; the outermost organizer when
// none does. Null when the press is outside every element.
export function pressTarget(target: Element): HTMLElement | null {
  const chain = pressChain(target);
  if (!chain.length) return null;
  let deepest = -1;
  chain.forEach((element, index) => {
    if (element.matches(SELECTED) || element.querySelector(SELECTED_INSIDE)) deepest = index;
  });
  let at = Math.min(deepest + 1, chain.length - 1);
  // A direct element takes the press from the organizer around it.
  if (at + 1 < chain.length && chain[at + 1].matches(DIRECT)) at += 1;
  return chain[at];
}

// The elements one level inside an organizer, in reading order: its own boxes
// and the elements drawn in it (not those of an organizer inside it).
export function stepChildren(organizer: HTMLElement): HTMLElement[] {
  return [...organizer.querySelectorAll<HTMLElement>(`${ORGANIZER}, ${ELEMENT}`)].filter(
    (element) => element.parentElement?.closest(ORGANIZER) === organizer,
  );
}

// The organizer an element sits in, or null.
export const organizerOf = (element: HTMLElement) => element.parentElement?.closest<HTMLElement>(ORGANIZER) ?? null;

// Selects an element as the keyboard does: an organizer selects when it takes
// focus; an element inside one selects on Enter (Selectable).
export function selectByKeyboard(element: HTMLElement) {
  element.focus({ preventScroll: false });
  if (element.matches(ELEMENT)) element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

// A pointer press is under way: the focus it gives an organizer must not
// select it (the press already chose what to select).
let pressing = false;
export function notePress() {
  if (pressing || typeof window === "undefined") return;
  pressing = true;
  const end = () => {
    pressing = false;
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
  };
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
}
export const pointerPressing = () => pressing;
