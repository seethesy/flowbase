import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { smallTargets } from "../e2e/tap-targets";

// The measuring of a phone's touch targets that the browser tests run in the
// page. Nothing is laid out here, so each element says where it is drawn
// (data-box="left top width height") and, when that is more, where a touch
// reaches it (data-reach, the same four).
type Box = { left: number; top: number; width: number; height: number };
const box = (element: Element, name: string): Box | null => {
  const [left, top, width, height] = (element.getAttribute(name) ?? "").split(" ").map(Number);
  return height === undefined ? null : { left, top, width, height };
};
const holds = ({ left, top, width, height }: Box, x: number, y: number) => x >= left && x < left + width && y >= top && y < top + height;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const { left, top, width, height } = box(this, "data-box") ?? { left: 0, top: 0, width: 0, height: 0 };
    return new DOMRect(left, top, width, height);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (box(this, "data-box") ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList;
  });
  Element.prototype.scrollIntoView = () => {};
  // The last one drawn there is on top.
  document.elementFromPoint = (x, y) => [...document.querySelectorAll("[data-box]")]
    .filter((element) => holds((box(element, "data-reach") ?? box(element, "data-box"))!, x, y)).at(-1) ?? null;
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "elementFromPoint");
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

const page = (html: string) => { document.body.innerHTML = html; };

describe("what a finger can't hit easily", () => {
  it("names a 20px button with its size, and leaves a 44px one out", () => {
    page(`
      <button data-box="20 20 44 44">Save</button>
      <button aria-label="Remove Chairs" data-box="200 20 20 20"></button>`);
    expect(smallTargets()).toEqual(['button "Remove Chairs" is 20×20']);
  });

  it("measures every kind of target: a link, a check, a switch, a tab and a menu line", () => {
    page(`
      <a href="#/tasks" data-box="20 20 60 18">View All</a>
      <input type="checkbox" aria-label="Done" data-box="20 120 18 18">
      <div role="switch" aria-label="Active" data-box="20 220 36 20"></div>
      <div role="tab" data-box="20 320 80 30">Details</div>
      <div role="menuitem" data-box="20 420 200 32">Duplicate</div>`);
    expect(smallTargets()).toEqual([
      'link "View All" is 60×18', 'checkbox "Done" is 18×18', 'switch "Active" is 36×20', 'tab "Details" is 80×30', 'menuitem "Duplicate" is 200×32',
    ]);
  });

  it("counts what a touch reaches around a small drawing", () => {
    page('<button aria-label="Fold Notes" data-box="100 100 28 28" data-reach="92 92 44 44"></button>');
    expect(smallTargets()).toEqual([]);
  });

  it("counts the label of a check", () => {
    page(`
      <label for="done" data-box="20 100 200 44">Done</label>
      <input id="done" type="checkbox" data-box="24 113 18 18">`);
    expect(smallTargets()).toEqual([]);
  });

  it("names two targets that lie over each other", () => {
    page(`
      <button data-box="20 20 60 44">Edit</button>
      <button data-box="70 20 60 44">Copy</button>`);
    expect(smallTargets()).toEqual(['button "Edit" is partly under button "Copy"']);
  });

  it("takes a part that a menu's edge cuts off for no overlap", () => {
    page(`
      <nav style="overflow: hidden" data-box="0 0 240 800"><a href="#/me" data-box="0 700 244 60" data-reach="0 700 240 60">Test Admin</a></nav>
      <button aria-label="Close Navigation" data-box="240 0 150 800"></button>`);
    expect(smallTargets()).toEqual([]);
  });

  it("accepts two of 24px with 8px between, and names two that are nearer", () => {
    page(`
      <a href="#/a" data-box="20 20 120 24">Fall Gala</a><a href="#/b" data-box="20 52 120 24">Juniper &amp; Co.</a>
      <button aria-label="Up" data-box="200 20 24 44"></button><button aria-label="Down" data-box="230 20 24 44"></button>`);
    expect(smallTargets()).toEqual([
      'button "Up" is 24×44, 6px from button "Down"',
      'button "Down" is 24×44, 6px from button "Up"',
    ]);
  });

  it("names a 24px one with nothing near it: there is room for 44", () => {
    page('<a href="#/a" data-box="20 200 120 24">Fall Gala</a>');
    expect(smallTargets()).toEqual(['link "Fall Gala" is 120×24']);
  });

  it("names one that something else covers", () => {
    page(`
      <button data-box="20 20 120 44">Save</button>
      <div data-box="0 0 390 100"></div>`);
    expect(smallTargets()).toEqual(['button "Save" can\'t be pressed at its middle']);
  });

  it("leaves out a link inside a sentence, but not one that stands alone", () => {
    page(`
      <p>Change it in <a href="#/settings" data-box="90 20 60 18">Settings</a>.</p>
      <p><a href="#/help" data-box="20 120 60 18">Help</a></p>`);
    document.querySelector("p")!.setAttribute("data-box", "20 20 300 18");
    expect(smallTargets()).toEqual(['link "Help" is 60×18']);
  });

  it("leaves out what nobody can press: hidden, disabled, aria-hidden and off the screen", () => {
    page(`
      <button style="visibility: hidden" data-box="20 20 20 20">Hidden</button>
      <button style="display: none">Gone</button>
      <button disabled data-box="20 80 20 20">Disabled</button>
      <button aria-disabled="true" data-box="20 140 20 20">Locked</button>
      <div aria-hidden="true"><button data-box="20 200 20 20">Unseen</button></div>
      <div inert><button data-box="20 260 20 20">Behind</button></div>
      <a href="#/menu" data-box="-300 320 200 20">Closed Menu</a>`);
    expect(smallTargets()).toEqual([]);
  });

  it("leaves out a link drawn for a screen reader only", () => {
    page('<a href="#/main" data-box="20 20 1 1" data-reach="-9 -9 1 1">Skip to Content</a>');
    expect(smallTargets()).toEqual([]);
  });

  it("names only what is in one part of the page when asked", () => {
    page(`
      <button data-box="20 20 20 20">Behind</button>
      <nav class="menu"><a href="#/tasks" data-box="200 20 200 30">Tasks</a></nav>`);
    expect(smallTargets(".menu")).toEqual(['link "Tasks" is 200×30']);
  });

  it("leaves out fields to type in", () => {
    page('<input aria-label="Name" data-box="20 20 200 38"><textarea aria-label="Notes" data-box="20 100 200 38"></textarea>');
    expect(smallTargets()).toEqual([]);
  });
});
