import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AvailabilityData } from "../../shared/availability";
import { narrowPeople, PersonPicker, pickerPeople } from "../../src/features/staff/person-picker";

// The staffing sheet's person picker: groups, search, keys and
// typed names. Invented names only.
const dana = { id: "a1000000-0000-4000-8000-000000000001", name: "Dana Fox" };
const adam = { id: "a1000000-0000-4000-8000-000000000002", name: "Adam Hale" };
const kai = { id: "a1000000-0000-4000-8000-000000000003", name: "Kai Brooks" };
const nora = { id: "a1000000-0000-4000-8000-000000000004", name: "Nora Quinn" };
const date = "2026-12-18";
// Kai is out until 4PM; Nora all day; Dana and Adam are free.
const availability: AvailabilityData = {
  unavailable: [
    { userId: kai.id, from: date, to: date, startTime: null, endTime: "16:00", note: "" },
    { userId: nora.id, from: date, to: date, startTime: null, endTime: null, note: "Exam" },
  ],
  usualWeeks: [],
};

describe("the picker's people", () => {
  it("groups Available, Part of the day (with free hours), Unavailable, by name in each", () => {
    const people = pickerPeople([nora, kai, dana, adam], availability, date, "2PM–8PM");
    expect(people.map((person) => [person.name, person.state])).toEqual([
      ["Adam Hale", "available"], ["Dana Fox", "available"], ["Kai Brooks", "part"], ["Nora Quinn", "off"],
    ]);
    expect(people[2].free).toBe("from 4PM");
    expect(people[3].hint).toBe("Exam");
  });
  it("is one plain group by name without availability (the event page)", () => {
    expect(pickerPeople([nora, dana], undefined, date, "").map((person) => [person.name, person.state]))
      .toEqual([["Dana Fox", "plain"], ["Nora Quinn", "plain"]]);
  });
  it("narrows by any part of the name, ignoring case and spaces", () => {
    expect(narrowPeople([dana, adam, kai, nora], " DA ").map((person) => person.name)).toEqual(["Dana Fox", "Adam Hale"]);
    expect(narrowPeople([dana, adam], "")).toHaveLength(2);
  });
});

const renderPicker = (value = "", onPick = vi.fn()) => {
  render(<PersonPicker value={value} people={[nora, kai, dana, adam]} availability={availability} date={date} time="2PM–8PM"
    placeholder="No one yet" placeholderId="staffing-sheet.role.no-one" onPick={onPick} />);
  return onPick;
};
const openPicker = () => {
  fireEvent.click(screen.getByRole("combobox", { name: "Person" }));
  return screen.getByRole("dialog", { name: "Person" });
};

describe("the person picker", () => {
  it("opens with the search focused; typing narrows and Enter picks the first match", () => {
    const onPick = renderPicker();
    expect(screen.getByRole("combobox", { name: "Person" })).toHaveTextContent("No one yet");
    const dialog = openPicker();
    const search = within(dialog).getByRole("combobox", { name: "Search People" });
    expect(search).toHaveFocus();
    expect(within(dialog).getAllByRole("option")).toHaveLength(4);
    fireEvent.change(search, { target: { value: "da" } });
    expect(within(dialog).getAllByRole("option").map((option) => option.textContent)).toEqual(["Adam Hale", "Dana Fox", "Use “da” As Typed"]);
    expect(within(dialog).getByRole("option", { name: "Adam Hale" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(within(dialog).getByRole("option", { name: "Dana Fox" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith({ assigneeId: dana.id, name: dana.name });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("colours people by group, with free hours and the reason on hover", () => {
    renderPicker();
    const dialog = openPicker();
    expect(within(dialog).getByRole("option", { name: "Dana Fox" })).toHaveClass("is-available");
    expect(within(dialog).getByRole("option", { name: /Kai Brooks/ })).toHaveClass("is-part");
    expect(within(dialog).getByRole("option", { name: /Kai Brooks/ })).toHaveTextContent("Kai Brooksfrom 4PM");
    expect(within(dialog).getByRole("option", { name: "Nora Quinn" })).toHaveClass("is-off");
    expect(within(dialog).getByRole("option", { name: "Nora Quinn" })).toHaveAttribute("title", "Exam");
    expect(within(dialog).getByRole("group", { name: "Unavailable" })).toBeInTheDocument();
  });
  it("keeps a name nobody has as typed, by click or by Enter", () => {
    const onPick = renderPicker();
    let dialog = openPicker();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Search People" }), { target: { value: "Ian from the farm" } });
    fireEvent.click(within(dialog).getByRole("option", { name: "Use “Ian from the farm” As Typed" }));
    expect(onPick).toHaveBeenLastCalledWith({ person: "Ian from the farm" });
    dialog = openPicker();
    const search = within(dialog).getByRole("combobox", { name: "Search People" });
    fireEvent.change(search, { target: { value: "Seb?" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith({ person: "Seb?" });
  });
  it("picks an unavailable person, clears with Clear, and Esc closes with no change", () => {
    const onPick = renderPicker("Dana Fox");
    let dialog = openPicker();
    fireEvent.click(within(dialog).getByRole("option", { name: "Nora Quinn" }));
    expect(onPick).toHaveBeenLastCalledWith({ assigneeId: nora.id, name: nora.name });
    dialog = openPicker();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
    expect(onPick).toHaveBeenLastCalledWith({ person: "" });
    openPicker();
    act(() => { fireEvent.keyDown(document, { key: "Escape" }); });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Enter with nothing typed closes with no change.
    dialog = openPicker();
    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Search People" }), { key: "Enter" });
    expect(onPick).toHaveBeenCalledTimes(2);
  });
});
