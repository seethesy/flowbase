import { afterEach, describe, expect, it } from "vitest";
import { organizerOf, pressChain, pressTarget, stepChildren } from "../../src/app/live-edit/selection-step";

// Selection goes from the outside in. A page block (organizer)
// holding two fields and a card whose box holds a heading, on plain DOM.

function page() {
  document.body.innerHTML = `
    <div class="page-zoom">
      <div id="fields" data-grid-key="page:p" data-slot-key="0.0">
        <span id="a" data-selectable="field:a"><b id="a-text">Client</b></span>
        <span id="b" data-selectable="field:b">Venue</span>
        <p id="plain">plain words</p>
      </div>
      <div id="card" data-grid-key="page:p" data-slot-key="0.1">
        <div id="box" data-grid-key="card:c" data-slot-key="0.0">
          <h3 id="heading" data-selectable="heading:h">Title</h3>
        </div>
        <div id="empty" data-grid-key="card:c" data-slot-key="1.0" data-empty-cell="1.0"></div>
      </div>
    </div>`;
  return (id: string) => document.getElementById(id)!;
}
const select = (element: HTMLElement | null) => {
  for (const each of document.querySelectorAll("[data-selected]")) each.removeAttribute("data-selected");
  element?.setAttribute("data-selected", "true");
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a press selects the organizer first, then the element inside", () => {
  it("chains the organizers outermost first, then the innermost element", () => {
    const $ = page();
    expect(pressChain($("a-text"))).toEqual([$("fields"), $("a")]);
    expect(pressChain($("heading"))).toEqual([$("card"), $("box"), $("heading")]);
    expect(pressChain($("plain"))).toEqual([$("fields")]);
    // An empty cell isn't an organizer.
    expect(pressChain($("empty"))).toEqual([$("card")]);
  });

  it("first press: the organizer; second: the element; then other elements directly", () => {
    const $ = page();
    expect(pressTarget($("a-text"))).toBe($("fields"));
    select($("fields"));
    expect(pressTarget($("a-text"))).toBe($("a"));
    select($("a"));
    // Another field of the same organizer, in one press.
    expect(pressTarget($("b"))).toBe($("b"));
    // Pressing the selected field again keeps it.
    expect(pressTarget($("a-text"))).toBe($("a"));
    // Plain words in the organizer select the organizer.
    expect(pressTarget($("plain"))).toBe($("fields"));
  });

  it("an organizer inside an organizer's grid is a step of its own", () => {
    const $ = page();
    expect(pressTarget($("heading"))).toBe($("card"));
    select($("card"));
    expect(pressTarget($("heading"))).toBe($("box"));
    select($("box"));
    expect(pressTarget($("heading"))).toBe($("heading"));
    // With the heading selected, a press in another organizer starts there.
    select($("heading"));
    expect(pressTarget($("b"))).toBe($("fields"));
  });

  // A record page's field card (Event details): one press on a field box selects it.
  it("selects a field card's box in one press; its frame or header selects the card", () => {
    document.body.innerHTML = `
      <div id="details" data-grid-key="page:p" data-slot-key="0.0">
        <h2 id="header">Event details</h2>
        <div id="guests" data-grid-key="card:f" data-slot-key="0.0" data-select-direct="true"><b id="guests-text">120</b></div>
        <div id="venue" data-grid-key="card:f" data-slot-key="0.1" data-select-direct="true">Maple Hall</div>
      </div>`;
    const $ = (id: string) => document.getElementById(id)!;
    expect(pressTarget($("guests-text"))).toBe($("guests"));
    expect(pressTarget($("header"))).toBe($("details"));
    select($("guests"));
    expect(pressTarget($("venue"))).toBe($("venue"));
    expect(pressTarget($("header"))).toBe($("details"));
    select($("details"));
    expect(pressTarget($("guests-text"))).toBe($("guests"));
  });

  it("one of a multi-selection counts as selected", () => {
    const $ = page();
    $("fields").setAttribute("data-grouped", "true");
    expect(pressTarget($("a-text"))).toBe($("a"));
  });

  it("lists an organizer's own elements for Enter and Tab, not those of an organizer inside it", () => {
    const $ = page();
    expect(stepChildren($("fields"))).toEqual([$("a"), $("b")]);
    expect(stepChildren($("card"))).toEqual([$("box")]);
    expect(stepChildren($("box"))).toEqual([$("heading")]);
    expect(organizerOf($("b"))).toBe($("fields"));
    expect(organizerOf($("box"))).toBe($("card"));
    expect(organizerOf($("fields"))).toBeNull();
  });
});
