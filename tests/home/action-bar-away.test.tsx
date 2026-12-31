import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { riseOver } from "../../src/components/layout/page-jump";
import { shiftIntoRoom } from "../../src/components/layout/field-in-view";
import { ActionBar } from "../../src/features/home/action-bar";

// On a phone the action bar steps aside while a field has the focus and while
// the page scrolls down, and what is around it keeps clear of it.

const away = () => document.querySelector("[data-action-bar]")!.getAttribute("data-away");
const notes = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
const width = (phone: boolean) => vi.stubGlobal("matchMedia", (media: string) => ({
  media, matches: phone && media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined,
}));
const mount = () => render(
  <TestAuth><MemoryRouter>
    <label>Notes<textarea defaultValue="Buy ice" /></label>
    <label>Total<input defaultValue="120" onFocus={(event) => event.currentTarget.select()} /></label>
    <label>Done<input type="checkbox" /></label>
    <label>Code<input readOnly value="A1" /></label>
    <button type="button" role="combobox" aria-label="Status" aria-expanded="false" aria-controls="none">Any</button>
    <ActionBar />
  </MemoryRouter></TestAuth>,
);
// The browser says so when the text selected in a box changes.
const select = (field: HTMLTextAreaElement | HTMLInputElement, from: number, to: number) => act(() => {
  field.setSelectionRange(from, to);
  fireEvent.select(field);
});
const frame = () => act(async () => { await new Promise(requestAnimationFrame); });

beforeEach(() => {
  width(true);
  vi.mocked(fetch).mockImplementation(async () => Response.json(null));
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("a field with the focus", () => {
  it("sends the bar away, and leaving the field brings it back", () => {
    mount();
    expect(away()).toBeNull();
    act(() => notes().focus());
    expect(away()).toBe("field");
    act(() => notes().blur());
    expect(away()).toBeNull();
    act(() => notes().focus());
    act(() => screen.getByRole("combobox", { name: "Status" }).focus());
    expect(away()).toBeNull();
  });

  it.each([["checkbox", "Done"], ["textbox", "Code"], ["combobox", "Status"]])("isn't one nobody types in: %s %s", (role, name) => {
    mount();
    act(() => screen.getByRole(role, { name }).focus());
    expect(away()).toBeNull();
  });

  it("brings the bar back while the person has text selected in it, for Taskify", async () => {
    mount();
    act(() => notes().focus());
    await frame();
    select(notes(), 0, 7);
    expect(away()).toBeNull();
    select(notes(), 7, 7);
    expect(away()).toBe("field");
  });

  it("keeps the bar away when the field selected its own text as it got the focus", async () => {
    mount();
    const total = screen.getByRole<HTMLInputElement>("textbox", { name: "Total" });
    act(() => total.focus());
    await frame();
    act(() => { fireEvent.select(total); });
    expect(total.selectionEnd).toBe(3);
    expect(away()).toBe("field");
  });

  it("brings the bar back when it is taken off the page", async () => {
    mount();
    const box = document.createElement("input");
    document.body.append(box);
    act(() => box.focus());
    expect(away()).toBe("field");
    await act(async () => { box.remove(); });
    expect(away()).toBeNull();
  });

  it("leaves a minimized bar minimized", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    act(() => notes().focus());
    expect(away()).toBe("field");
    act(() => notes().blur());
    expect(away()).toBeNull();
    expect(screen.getByRole("button", { name: /^Open the Actions bar/ })).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("changes nothing on a wider screen", () => {
    width(false);
    mount();
    act(() => notes().focus());
    expect(away()).toBeNull();
  });
});

describe("scrolling", () => {
  let at = 0;
  const scroll = (to: number) => act(() => {
    at = to;
    fireEvent.scroll(window);
  });
  beforeEach(() => {
    at = 0;
    vi.useFakeTimers();
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => at);
    vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(3000);
  });

  it("down sends the bar away until the page rests or goes up", () => {
    mount();
    scroll(4);
    expect(away()).toBeNull();
    scroll(40);
    expect(away()).toBe("scroll");
    scroll(30);
    expect(away()).toBeNull();
    scroll(200);
    expect(away()).toBe("scroll");
    act(() => { vi.advanceTimersByTime(300); });
    expect(away()).toBeNull();
  });

  it("past the page's end and back isn't scrolling up or down", () => {
    mount();
    const end = 3000 - window.innerHeight;
    scroll(end);
    act(() => { vi.advanceTimersByTime(300); });
    scroll(end + 60);
    expect(away()).toBeNull();
    scroll(end);
    expect(away()).toBeNull();
  });
});

describe("what keeps clear of the bars", () => {
  it("the jump buttons rise above a bar that was moved under them, and stay beside any other", () => {
    const buttons = { left: 330, right: 374, top: 676, bottom: 772 };
    expect(riseOver(buttons, { left: 200, right: 382, top: 700, bottom: 749 })).toBe(80);
    expect(riseOver(buttons, { left: 20, right: 320, top: 700, bottom: 749 })).toBe(0);
    expect(riseOver(buttons, { left: 200, right: 382, top: 780, bottom: 829 })).toBe(0);
    expect(riseOver(buttons, { left: 200, right: 382, top: 400, bottom: 449 })).toBe(0);
  });

  it("a field scrolls into the room left by the top bar and the keyboard, and one taller than it stays", () => {
    const room = { top: 62, bottom: 500 };
    expect(shiftIntoRoom({ top: 200, bottom: 238 }, room)).toBe(0);
    expect(shiftIntoRoom({ top: 480, bottom: 518 }, room)).toBe(26);
    expect(shiftIntoRoom({ top: 40, bottom: 78 }, room)).toBe(-30);
    expect(shiftIntoRoom({ top: 100, bottom: 900 }, room)).toBe(0);
  });
});
