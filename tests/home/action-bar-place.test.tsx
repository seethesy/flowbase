import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../../src/app/auth";
import { ActionBar } from "../../src/features/home/action-bar";
import { cornerOf, labelShift, opening, placeAt, storedPlace, storePlace, type Area } from "../../src/features/home/action-bar-place";
import { focusBar, pressShortcut } from "../../src/app/shortcut-press";
import { userSchema } from "../../shared/users";
import { seedUsers } from "../../worker/db/seed";

// Where the action bar sits once it is moved: always inside the page area,
// clear of a bottom bar, and remembered per person on this device.

// A 1280×800 window beside a 240px sidebar and under a 72px top bar.
const area: Area = { left: 248, top: 80, right: 1272, bottom: 792 };
const bar = { width: 200, height: 40 };
const inArea = (corner: { left: number; top: number }, size = bar, within = area) =>
  corner.left >= within.left && corner.top >= within.top && corner.left + size.width <= within.right && corner.top + size.height <= within.bottom;

afterEach(() => localStorage.clear());

describe("the bar's place", () => {
  it("comes back where the bar was let go", () => {
    const place = placeAt(area, bar, { left: 600, top: 300 });
    const corner = cornerOf(area, bar, place);
    expect(corner.left).toBeCloseTo(600, 0);
    expect(corner.top).toBeCloseTo(300, 0);
  });

  it.each([
    ["under the sidebar", { left: 0, top: 400 }, { left: 248, top: 400 }],
    ["under the top bar", { left: 600, top: 0 }, { left: 600, top: 80 }],
    ["past the bottom right corner", { left: 5000, top: 5000 }, { left: 1072, top: 752 }],
  ])("stops at the edge when dragged %s", (_, to, stops) => {
    const corner = cornerOf(area, bar, placeAt(area, bar, to));
    expect(corner.left).toBeCloseTo(stops.left, 0);
    expect(corner.top).toBeCloseTo(stops.top, 0);
    expect(inArea(corner)).toBe(true);
  });

  it("is a share of the page area, so a smaller window keeps the bar inside and a larger one puts it back", () => {
    const place = placeAt(area, bar, { left: 1072, top: 752 });
    const small: Area = { left: 76, top: 80, right: 692, bottom: 492 };
    expect(inArea(cornerOf(small, bar, place), bar, small)).toBe(true);
    const back = cornerOf(area, bar, place);
    expect([Math.round(back.left), Math.round(back.top)]).toEqual([1072, 752]);
  });

  it("starts at the page area's left edge when the bar is wider than it", () => {
    expect(cornerOf({ left: 8, top: 80, right: 152, bottom: 492 }, bar, { x: 0.9, y: 0.5 }).left).toBe(8);
  });

  it("rises above each bottom bar it would cover, and leaves the others alone", () => {
    const place = placeAt(area, bar, { left: 600, top: 700 });
    const foot = { left: 500, top: 690, right: 900, bottom: 760 };
    expect(cornerOf(area, bar, place, [foot]).top).toBe(642);
    expect(cornerOf(area, bar, place, [{ ...foot, top: 630, bottom: 680 }, foot]).top).toBe(582);
    expect(Math.round(cornerOf(area, bar, place, [{ ...foot, left: 900, right: 1200 }]).top)).toBe(700);
  });

  it("opens labels and menus down from the upper half and up from the lower", () => {
    expect(opening(area, bar, { left: 1072, top: 80 })).toEqual({ down: true, room: 672 });
    expect(opening(area, bar, { left: 248, top: 752 })).toEqual({ down: false, room: 672 });
  });

  it("moves a label in from a side only as far as it needs", () => {
    expect(labelShift(area, { left: 600, right: 700 })).toBe(0);
    expect(labelShift(area, { left: 230, right: 330 })).toBe(18);
    expect(labelShift(area, { left: 1200, right: 1300 })).toBe(-28);
  });

  it("is kept apart for each person, and anything else saved there is ignored", () => {
    storePlace("ana", { x: 0.9, y: 0.1 });
    expect(storedPlace("ana")).toEqual({ x: 0.9, y: 0.1 });
    expect(storedPlace("ben")).toBeNull();
    storePlace("ben", { x: 0.2, y: 0.5 });
    storePlace("ana", null);
    expect(storedPlace("ana")).toBeNull();
    expect(storedPlace("ben")).toEqual({ x: 0.2, y: 0.5 });
    for (const broken of ["{", "null", "[]", '{"x":4,"y":0.5}', '{"x":"0.5","y":0.5}']) {
      localStorage.setItem("flowbase.action-bar.place.ana", broken);
      expect(storedPlace("ana"), broken).toBeNull();
    }
  });
});

describe("the bar on a page", () => {
  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async () => Response.json(null));
    // jsdom lays nothing out: a 1024×768 window with nothing beside the bar.
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
  });
  afterEach(() => vi.restoreAllMocks());

  const people = seedUsers.slice(0, 2).map((user) => userSchema.parse({ ...user, secondaryEmail: null, invitedAt: "2026-10-20T00:00:00.000Z", activatedAt: "2026-10-20T00:00:00.000Z" }));
  const as = (person: number) => (
    <AuthContext.Provider value={{ user: people[person], signOut: async () => {} }}>
      <MemoryRouter><ActionBar /></MemoryRouter>
    </AuthContext.Provider>
  );
  const host = () => document.querySelector<HTMLElement>("[data-action-bar]")!;
  const handle = () => screen.getByRole("button", { name: "Move the Actions bar. Drag, or use the arrow keys. Home puts it back." });
  const icon = () => screen.getByRole("button", { name: /^Open the Actions bar/ });

  it("shows each person their own place and whether they closed it", () => {
    const { rerender } = render(as(0));
    expect(host()).not.toHaveAttribute("data-placed");
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    expect(host()).toHaveAttribute("data-placed");
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    expect(icon()).toBeInTheDocument();
    rerender(as(1));
    expect(host()).not.toHaveAttribute("data-placed");
    expect(handle()).toBeInTheDocument();
    rerender(as(0));
    expect(host()).toHaveAttribute("data-placed");
    expect(icon()).toBeInTheDocument();
  });

  it("gives focus to the icon and back to the first button, also when the shortcut opens the bar", () => {
    render(as(0));
    const minimize = screen.getByRole("button", { name: "Minimize" });
    minimize.focus();
    fireEvent.click(minimize);
    expect(icon()).toHaveFocus();
    act(() => void pressShortcut("quick-actions"));
    focusBar();
    expect(document.querySelector("[data-bar-button]")).toHaveFocus();
  });

  it("moves from the handle's arrow keys without moving between the buttons, and Home puts it back", () => {
    render(as(0));
    handle().focus();
    fireEvent.keyDown(handle(), { key: "ArrowDown" });
    fireEvent.keyDown(handle(), { key: "ArrowRight", shiftKey: true });
    expect(handle()).toHaveFocus();
    expect(host()).toHaveAttribute("data-placed");
    fireEvent.keyDown(handle(), { key: "Home" });
    expect(handle()).toHaveFocus();
    expect(host()).not.toHaveAttribute("data-placed");
    expect(storedPlace(people[0].id)).toBeNull();
  });

  it("a press that doesn't travel is no drag, and one the browser takes away puts the bar back", () => {
    render(as(0));
    const at = (x: number, y: number) => ({ pointerId: 1, button: 0, buttons: 1, clientX: x, clientY: y, pointerType: "mouse" });
    fireEvent.pointerDown(handle(), at(10, 10));
    fireEvent.pointerMove(handle(), at(12, 12));
    fireEvent.pointerUp(handle(), at(12, 12));
    expect(host()).not.toHaveAttribute("data-placed");
    // A press whose release never came drags nothing once no button is down.
    fireEvent.pointerDown(handle(), at(10, 10));
    fireEvent.pointerMove(handle(), { ...at(200, 300), buttons: 0 });
    expect(host()).not.toHaveAttribute("data-placed");
    fireEvent.pointerDown(handle(), at(10, 10));
    fireEvent.pointerMove(handle(), at(200, 300));
    expect(host()).toHaveAttribute("data-dragging");
    fireEvent.pointerCancel(handle(), at(200, 300));
    expect(host()).not.toHaveAttribute("data-dragging");
    expect(host()).not.toHaveAttribute("data-placed");
    expect(storedPlace(people[0].id)).toBeNull();
  });
});
