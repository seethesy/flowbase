import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SearchAdd } from "../../src/features/sales/structured-editor/priced-sections";

// The structured editor's Add item search: leaving the
// box closes its list a moment later, and coming back cancels that close. A
// custom item's form filled in quickly and then a new search kept closing the
// new list (CI).
afterEach(() => { vi.useRealTimers(); });

const setup = () => render(
  <>
    <SearchAdd label="Add Item" placeholder="Search" options={[]} disabled={false} onPick={() => undefined}
      createLabel={(typed) => `Create a Custom Item "${typed}"`} onCreate={() => undefined} />
    <input aria-label="Elsewhere" />
  </>,
);

describe("SearchAdd", () => {
  it("a list opened again right after leaving the box stays open", () => {
    vi.useFakeTimers();
    setup();
    const search = screen.getByRole("combobox", { name: "Add Item" });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "Late-night sliders" } });
    // Off to another field (the custom item's form) and straight back.
    fireEvent.blur(search);
    act(() => { vi.advanceTimersByTime(50); });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "Hot Cocoa Bar" } });
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole("option", { name: /Create a Custom Item "Hot Cocoa Bar"/ })).toBeTruthy();
  });

  it("leaving the box still closes the list", () => {
    vi.useFakeTimers();
    setup();
    const search = screen.getByRole("combobox", { name: "Add Item" });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "Hot Cocoa Bar" } });
    expect(screen.getByRole("listbox", { name: "Add Item" })).toBeTruthy();
    fireEvent.blur(search);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByRole("listbox", { name: "Add Item" })).toBeNull();
  });
});
