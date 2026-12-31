import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { EventLines, LeadLines, StaffLines } from "../../src/features/home/dashboard-lists";
import { TestAuth } from "../auth-provider";

// What a row tells its narrow card: which cell is the name, which has a heading
// of its own and which has nothing to show. Invented records only.
const id = (end: string) => `e0000000-0000-4000-8000-0000000000${end}`;
const draw = (list: ReactNode) => render(<MemoryRouter><TestAuth>{list}</TestAuth></MemoryRouter>);
const cells = (name: RegExp) => within(screen.getByRole("row", { name })).getAllByRole("cell");
const to = (path: string) => path;

it("an event: its name, its guests under their heading, and no place for a venue or guests it doesn't have", () => {
  draw(<EventLines to={to} rows={[
    { id: id("01"), date: "2026-12-11T17:00:00.000Z", event: "Fall gala", venue: "Harbor Hall", guests: 120 },
    { id: id("02"), date: "2026-12-12T17:00:00.000Z", event: "Tasting", venue: null, guests: null },
  ]} />);
  const [date, name, venue, guests] = cells(/Fall gala/);
  expect(date).toHaveTextContent("Dec 11, 2026");
  expect(name).toHaveAttribute("data-line", "name");
  expect(venue).not.toHaveAttribute("data-line");
  expect(guests).toHaveAttribute("data-label", "Guests");
  const none = cells(/Tasting/);
  expect(none[2]).toHaveAttribute("data-line", "none");
  expect(none[3]).toHaveAttribute("data-line", "none");
  // A table still shows a dash there.
  expect(none[2]).toHaveTextContent("—");
});

it("a lead: its warning sign, its client's name, and no place for an event or date it doesn't have", () => {
  draw(<LeadLines to={to} rows={[{ id: id("03"), client: "Juniper Press", clientId: id("04"), event: "", eventId: null, date: null, status: "inquiry", warnings: [] }]} />);
  expect(cells(/Juniper Press/).map((cell) => cell.getAttribute("data-line"))).toEqual(["mark", "name", "none", "none", null]);
});

it("a person at work: their name, then since when", () => {
  draw(<StaffLines to={to} rows={[{ id: id("05"), name: "Sam Rivera", position: "Captain", since: "2026-12-11T17:00:00.000Z" }]} />);
  const [name, , since] = cells(/Sam Rivera/);
  expect(name).toHaveAttribute("data-line", "name");
  expect(since).toHaveAttribute("data-label", "Since");
});
