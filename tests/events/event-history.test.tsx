import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { EventActivity } from "../../shared/event-activity";
import type { FileEntry } from "../../shared/file-history";
import { DayName, EventHistoryEntry, groupByDay } from "../../src/features/events/event-history";

afterEach(cleanup);

const base: EventActivity = {
  id: "f0000000-0000-4000-8000-000000000001", kind: "details", record: "event", action: "update", automatic: false,
  actorId: "a0000000-0000-4000-8000-000000000001", actorName: "Ash Lane", at: "2026-12-21T19:30:00.000Z",
  subject: "", amountCents: null, reason: "", changes: {},
};
const ofFile = (change: FileEntry["change"], extra: Partial<FileEntry> = {}): Partial<EventActivity> => ({
  kind: "files", record: "file", file: { change, kind: "document", names: ["Permit"], renamed: null, moved: null, ...extra },
});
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
  ["a cleared field", { changes: { dressCode: { before: "Black tie", after: "" } } }, "Ash Lane cleared Dress Code, which was Black tie"],
  ["dates and times", { changes: { date: { before: "2026-12-11", after: "2026-12-12" }, startTime: { before: "17:00", after: "18:30" } } },
    "Ash Lane changed Date from Dec 11, 2026 to Dec 12, 2026, changed Start Time from 5:00 PM to 6:30 PM"],
  ["a field kept by id", { changes: { pocContactId: { before: "x", after: "y" } } }, "Ash Lane changed Point of Contact"],
  ["a new event", { action: "create", changes: { status: { before: null, after: "preparation" } } }, "Ash Lane created the event as Confirmed"],
  ["a status change by hand", { record: "status", changes: { status: { before: "pending", after: "preparation" } }, reason: "Deposit paid" },
    "Ash Lane changed Status from Pending to ConfirmedDeposit paid"],
  ["a status change the app made", { record: "status", automatic: true, actorId: null, actorName: null, changes: { status: { before: "preparation", after: "finished" } } },
    "Ace CRM changed Status from Confirmed to Finished · Automatic"],
  ["an added menu item", { record: "dish", action: "create", subject: "Lemon tart" }, "Ash Lane added Lemon tart to the menu"],
  ["a removed menu item", { record: "dish", action: "archive", subject: "Lemon tart" }, "Ash Lane removed Lemon tart from the menu"],
  ["a changed menu item", { record: "dish", subject: "Lemon tart", changes: { plannedQuantity: { before: 40, after: 60 } } },
    "Ash Lane changed Quantity from 40 to 60 on Lemon tart"],
  ["a Kitchen BEO changed by hand", { record: "kitchen_beo", changes: {
    "amount:Short rib": { before: "240 servings", after: "260 servings" }, "hidden:Pear tart": { before: false, after: true }, "courseTime:Dinner": { before: null, after: "18:30" },
    "added:Nut tart": { before: null, after: true }, "courseOrder:": { before: null, after: true }, "foodReadyBy:": { before: "16:30", after: "16:45" }, "kitchenBeoNotes:": { before: "Long", after: "Longer" },
  } }, "Ash Lane changed Quantity of Short rib from 240 servings to 260 servings, hid Pear tart, set Course Time of Dinner to 6:30 PM, added Nut tart, changed the order of the courses, changed Food Ready By from 4:30 PM to 4:45 PM, changed Notes on Kitchen BEO"],
  ["a person assigned", { record: "position", subject: "Server", changes: { person: { before: null, after: "Bo Reed" } } }, "Ash Lane assigned Bo Reed to Server"],
  ["a person taken off", { record: "position", subject: "Server", changes: { person: { before: "Bo Reed", after: null } } }, "Ash Lane took Bo Reed off Server"],
  ["a staffing day moved with the event", { kind: "staffing", record: "shift", subject: "setup", changes: {
    startsAt: { before: "2026-12-10T13:00:00.000Z", after: "2026-12-13T13:00:00.000Z" }, endsAt: { before: "2026-12-10T17:00:00.000Z", after: "2026-12-13T17:00:00.000Z" } } },
  "Ash Lane changed Start from Dec 10, 2026, 8:00 AM to Dec 13, 2026, 8:00 AM, changed End from Dec 10, 2026, 12:00 PM to Dec 13, 2026, 12:00 PM on Setup Day"],
  ["a timeline entry moved with the event", { record: "timeline", subject: "Guests arrive", changes: { startsAt: { before: "2026-12-11T23:00:00.000Z", after: "2026-12-14T23:00:00.000Z" } } },
    "Ash Lane changed Start from Dec 11, 2026, 6:00 PM to Dec 14, 2026, 6:00 PM on Guests arrive"],
  ["an added timeline entry", { record: "timeline", action: "create", subject: "Guests arrive" }, "Ash Lane added Guests arrive to the timeline"],
  ["a removed timeline entry", { record: "timeline", action: "archive", subject: "Guests arrive" }, "Ash Lane removed Guests arrive from the timeline"],
  ["who does a timeline entry", { record: "timeline", subject: "Guests arrive", changes: { who: { before: "staff", after: "role" } } }, "Ash Lane changed Who on Guests arrive"],
  ["a recorded payment", { record: "payment", action: "create", amountCents: 50_000 }, "Ash Lane recorded a payment of $500.00"],
  ["a scheduled payment", { record: "scheduled_payment", action: "create", subject: "Deposit", amountCents: 125_000 }, "Ash Lane scheduled Deposit, $1,250.00"],
  ["an added tab", { changes: { drinksTab: { before: false, after: true } } }, "Ash Lane added the Drinks tab"],
  ["a removed tab", { changes: { barTab: { before: true, after: false } } }, "Ash Lane removed the Bar tab"],
  ["a removed tab's rows deleted", { automatic: true, actorId: null, actorName: null, changes: { foodRowsDeleted: { before: null, after: 3 } } },
    "Ace CRM deleted 3 rows of the removed Food tab · Automatic"],
  ["a document made", { changes: { beo: { before: null, after: "Created" } } }, "Ash Lane created the BEO"],
  ["an added file", ofFile("added"), "Ash Lane added the document Permit"],
  ["photos added together", ofFile("added", { kind: "photo", names: ["IMG_1.jpg", "IMG_2.jpg"] }), "Ash Lane added 2 photos: IMG_1.jpg, IMG_2.jpg"],
  ["other files added together", ofFile("added", { names: ["Permit", "Menu"] }), "Ash Lane added 2 files: Permit, Menu"],
  ["a renamed file", ofFile("renamed", { renamed: { before: "Permit", after: "Fire permit" } }), "Ash Lane renamed the document Permit to Fire permit"],
  ["a photo's new caption", ofFile("captioned", { kind: "photo", names: ["IMG_1.jpg"], renamed: { before: "", after: "Head table" } }),
    "Ash Lane gave the photo IMG_1.jpg the caption Head table"],
  ["a photo's removed caption", ofFile("captioned", { kind: "photo", names: ["IMG_1.jpg"], renamed: { before: "Head table", after: "" } }),
    "Ash Lane removed the caption Head table from the photo IMG_1.jpg"],
  ["a moved file, one end hidden", ofFile("moved", { kind: "video", names: ["Toast.mp4"], moved: { from: "Synthetic Gala", to: null } }),
    "Ash Lane moved the video Toast.mp4 from Synthetic Gala to a record you can't open"],
  ["a new version", ofFile("replaced"), "Ash Lane added a new version of the document Permit"],
  ["a deleted file", ofFile("deleted"), "Ash Lane deleted the document Permit"],
  ["a restored file", ofFile("restored"), "Ash Lane restored the document Permit"],
  ["a file the app added", { ...ofFile("added"), automatic: true, actorId: null, actorName: null }, "Ace CRM added the document Permit · Automatic"],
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
