import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { EventActivity } from "../../shared/event-activity";
import { DayName, EventHistoryEntry, groupByDay } from "../../src/features/events/event-history";

afterEach(cleanup);

const base: EventActivity = {
  id: "f0000000-0000-4000-8000-000000000001", kind: "details", record: "event", action: "update", automatic: false,
  actorId: "a0000000-0000-4000-8000-000000000001", actorName: "Ash Lane", at: "2026-12-21T19:30:00.000Z",
  subject: "", amountCents: null, reason: "", changes: {},
};
const line = (entry: Partial<EventActivity>) => {
  const { container } = render(<ul><EventHistoryEntry entry={{ ...base, ...entry }} /></ul>);
  const text = container.querySelector(".event-history-text")!.textContent;
  cleanup();
  return text;
};

test("an entry has the person's initials, their name, the change and its time", () => {
  render(<ul><EventHistoryEntry entry={{ ...base, changes: { guestCount: { before: 100, after: 120 } } }} /></ul>);
  const row = within(screen.getByRole("listitem"));
  expect(row.getByText("AL")).toBeInTheDocument();
  expect(row.getByText("2:30 PM")).toBeInTheDocument();
  expect(screen.getByRole("listitem")).toHaveTextContent("Ash Lane changed Guests from 100 to 120");
});

test.each<[string, Partial<EventActivity>, string]>([
  ["a field that had no value", { changes: { guestCount: { before: null, after: 120 } } }, "Ash Lane set Guests to 120"],
  ["a cleared field", { changes: { dressCode: { before: "Black tie", after: "" } } }, "Ash Lane cleared Dress code, which was Black tie"],
  ["dates and times", { changes: { date: { before: "2026-12-11", after: "2026-12-12" }, startTime: { before: "17:00", after: "18:30" } } },
    "Ash Lane changed Date from Dec 11, 2026 to Dec 12, 2026, changed Start time from 5:00 PM to 6:30 PM"],
  ["a field kept by id", { changes: { pocContactId: { before: "x", after: "y" } } }, "Ash Lane changed Point of contact"],
  ["a new event", { action: "create", changes: { status: { before: null, after: "preparation" } } }, "Ash Lane created the event as Confirmed"],
  ["a status change by hand", { record: "status", changes: { status: { before: "pending", after: "preparation" } }, reason: "Deposit paid" },
    "Ash Lane changed Status from Pending to ConfirmedDeposit paid"],
  ["a status change the app made", { record: "status", automatic: true, actorId: null, actorName: null, changes: { status: { before: "preparation", after: "finished" } } },
    "Flowbase changed Status from Confirmed to Finished · Automatic"],
  ["an added menu item", { record: "dish", action: "create", subject: "Lemon tart" }, "Ash Lane added Lemon tart to the menu"],
  ["a removed menu item", { record: "dish", action: "archive", subject: "Lemon tart" }, "Ash Lane removed Lemon tart from the menu"],
  ["a changed menu item", { record: "dish", subject: "Lemon tart", changes: { plannedQuantity: { before: 40, after: 60 } } },
    "Ash Lane changed Quantity from 40 to 60 on Lemon tart"],
  ["a person assigned", { record: "position", subject: "Server", changes: { person: { before: null, after: "Bo Reed" } } }, "Ash Lane assigned Bo Reed to Server"],
  ["a person taken off", { record: "position", subject: "Server", changes: { person: { before: "Bo Reed", after: null } } }, "Ash Lane took Bo Reed off Server"],
  ["a recorded payment", { record: "payment", action: "create", amountCents: 50_000 }, "Ash Lane recorded a payment of $500.00"],
  ["a scheduled payment", { record: "scheduled_payment", action: "create", subject: "Deposit", amountCents: 125_000 }, "Ash Lane scheduled Deposit, $1,250.00"],
  ["an added tab", { changes: { drinksTab: { before: false, after: true } } }, "Ash Lane added the Drinks tab"],
  ["a removed tab", { changes: { barTab: { before: true, after: false } } }, "Ash Lane removed the Bar tab"],
  ["a removed tab's rows deleted", { automatic: true, actorId: null, actorName: null, changes: { foodRowsDeleted: { before: null, after: 3 } } },
    "Flowbase deleted 3 rows of the removed Food tab · Automatic"],
  ["a document made", { changes: { beo: { before: null, after: "Created" } } }, "Ash Lane created the BEO"],
])("%s reads in plain words", (_name, entry, text) => {
  expect(line(entry)).toBe(text);
});

test("entries are grouped by New York day in the order they came", () => {
  const at = (value: string) => ({ at: value });
  // 04:30 UTC is still the evening before in New York.
  const days = groupByDay([at("2026-12-23T15:00:00.000Z"), at("2026-12-23T04:30:00.000Z"), at("2026-12-22T15:00:00.000Z"), at("2026-12-20T15:00:00.000Z")]);
  expect(days.map((day) => [day.date, day.entries.length])).toEqual([["2026-12-23", 1], ["2026-12-22", 2], ["2026-12-20", 1]]);
});

test("days read Today, Yesterday, then the date", () => {
  const { container } = render(<>{["2026-12-23", "2026-12-22", "2026-12-21"].map((date) => <p key={date}><DayName date={date} today="2026-12-23" /></p>)}</>);
  expect([...container.querySelectorAll("p")].map((each) => each.textContent)).toEqual(["Today", "Yesterday", "Mon, Dec 21, 2026"]);
});
