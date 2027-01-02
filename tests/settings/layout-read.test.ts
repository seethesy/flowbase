import { describe, expect, it } from "vitest";
import { emptyLayout, layoutProblems, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { CONTENT_ORGANIZER_SOURCE } from "../../shared/organizers";
import { codeColumnIds, codeColumnsGrid, defaultBoxGrid, newRow, withCodeBlocks } from "../../shared/page-grid";
import { eventPage, kitchenBeoPage, menuItemPage, operationsPage, recipePage, staffPage } from "../../shared/page-layout-defaults";
import { layoutAsRead } from "../../worker/records/settings/layout-read";

// A saved page layout is read against the cards the page has now: a card the
// page no longer has is left out, and the page opens with the rest.
const ids = (doc: LayoutDoc) => doc.blocks.map((block) => (block.kind === "builtin" ? block.id : block.kind));

describe("a saved Staffing › Schedule layout from before My schedule", () => {
  it("leaves out My shifts and My availability and closes up their row, keeping the sheet and Notes in place", () => {
    const row = (cols: number[]) => ({ height: 300, cols, merges: [], stacks: [] });
    const saved: LayoutDoc = {
      ...emptyLayout(),
      grid: { rows: [row([10000]), row([5000, 5000]), row([10000])] },
      blocks: [
        { kind: "builtin", id: "staffing", x: 0, y: 0, w: 1, h: 1 },
        { kind: "builtin", id: "my-shifts", x: 0, y: 1, w: 1, h: 1 },
        { kind: "builtin", id: "time-off", x: 1, y: 1, w: 1, h: 1 },
        { kind: "builtin", id: "pinned-note", x: 0, y: 2, w: 1, h: 1 },
      ],
    };
    const read = layoutAsRead("staffing.schedule", saved);
    expect(read.grid.rows).toEqual([row([10000]), row([10000])]);
    expect(read.blocks).toEqual([
      { kind: "builtin", id: "staffing", x: 0, y: 0, w: 1, h: 1 },
      { kind: "builtin", id: "pinned-note", x: 0, y: 1, w: 1, h: 1 },
    ]);
  });
});

const added = (id: string): LayoutBlock => ({ kind: "card", id, x: 0, y: 0, w: 1, h: 1, card: {
  title: "Venue rules", organizer: "card", source: CONTENT_ORGANIZER_SOURCE, filters: [], limit: 10,
  display: { type: "boxes", grid: { rows: [newRow()] }, boxes: [{ id: "words", kind: "text", text: "Call the venue first", x: 0, y: 0, w: 1, h: 1 }] },
} });

// Settings' switches are one General card at the top, with no title showing.
describe("a saved Settings layout from before the General card", () => {
  const row = (height: number, cols = [10000]) => ({ height, cols, merges: [], stacks: [] });
  const at = (id: string, x: number, y: number): LayoutBlock => ({ kind: "builtin", id, x, y, w: 1, h: 1 });
  const general: LayoutBlock = { ...at("general", 0, 0), style: { titleHidden: true } };

  it("opens with General first and without the cards it took the place of, the rest as saved", () => {
    const notifications: LayoutBlock = { ...at("email-settings", 0, 0), hidePhone: true };
    const saved: LayoutDoc = {
      ...emptyLayout(),
      grid: { rows: [row(500), row(200), row(200, [5000, 5000]), row(100, [5000, 5000]), row(180)] },
      blocks: [notifications, at("google-calendar", 0, 1), at("calendar-feed", 0, 2), at("appearance", 1, 2), at("sounds", 0, 3), at("animations", 1, 3), { ...added("venue-rules"), y: 4 }],
    };
    const read = layoutAsRead("settings.notifications", saved);
    expect(read.blocks).toEqual([general, { ...notifications, y: 1 }, { ...added("venue-rules"), y: 2 }]);
    expect(read.grid.rows.slice(1)).toEqual([row(500), row(180)]);
    expect(layoutProblems("settings.notifications", read)).toEqual([]);
    // Read again as saved, nothing moves.
    expect(layoutAsRead("settings.notifications", read)).toEqual(read);
  });

  it("puts General above a layout that only places the notifications", () => {
    const saved: LayoutDoc = { ...emptyLayout(), grid: { rows: [row(300)] }, blocks: [at("email-settings", 0, 0)] };
    expect(layoutAsRead("settings.notifications", saved).blocks).toEqual([general, at("email-settings", 0, 1)]);
  });

  it("keeps the title an Admin turned on, and General where they put it", () => {
    const saved: LayoutDoc = { ...emptyLayout(), grid: { rows: [row(300), row(200)] }, blocks: [at("email-settings", 0, 0), at("general", 0, 1)] };
    expect(layoutAsRead("settings.notifications", saved)).toEqual(saved);
  });

  it("leaves a layout with only header edits to the page's own default", () => {
    expect(layoutAsRead("settings.notifications", emptyLayout())).toEqual(emptyLayout());
  });
});

const blocksOf = (cards: string[]) => cards.map((id) => ({ id, h: 8 }));
// Every row, column and stack line on the page holds a block.
const holes = (doc: LayoutDoc) => doc.grid.rows.flatMap((row, y) => row.cols.flatMap((_, x) => {
  const stack = row.stacks.find((each) => each.x === x);
  if (stack && stack.rows.length < 2) return [`${y}/${x} is a stack of one`];
  if (stack) return stack.rows.flatMap((_line, sub) => (doc.blocks.some((block) => block.y === y && block.at === x && block.sub === sub) ? [] : [`${y}/${x}/${sub}`]));
  return doc.blocks.some((block) => block.y === y && block.at === undefined && block.x === x) ? [] : [`${y}/${x}`];
}));

// The BEO and proposal pages once had more cards, in two columns under At a
// glance. A layout an Admin saved then opens with the cards there are now.
describe("a saved BEO or proposal page layout with the cards the page had before", () => {
  const saved = (columns: string[][]): LayoutDoc =>
    ({ ...emptyLayout(), ...codeColumnsGrid(blocksOf(["at-a-glance", ...columns.flat()]), { above: ["at-a-glance"], columns, weights: [2, 1] }) });

  it("opens the BEO page with At a glance, Document and Change log and no empty place", () => {
    const read = layoutAsRead("beo.detail", saved([["document", "beo-facts"], ["event", "client", "change-log"]]));
    expect(ids(read)).toEqual(["at-a-glance", "document", "change-log"]);
    expect(read.grid.rows).toHaveLength(2);
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("beo.detail", read)).toEqual([]);
  });

  it("opens the proposal page with At a glance, Notes and Document across the page, and drops the old card's field boxes", () => {
    const old = saved([["notes", "document", "proposal-facts"], ["event", "client", "versions", "change-log"]]);
    old.fieldBoxes = { "proposal-facts": { boxes: [{ id: "b1", kind: "field", field: "title", x: 0, y: 0, w: 6, h: 2 }] } };
    const read = layoutAsRead("proposals.detail", old);
    expect(ids(read)).toEqual(["at-a-glance", "notes", "document"]);
    // The side column had only cards that are gone, so the other one has the width.
    expect(read.grid.rows.map((row) => row.cols)).toEqual([[10000], [10000]]);
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("proposals.detail", read)).toEqual([]);
  });

  it("opens Company settings › Defaults without the settings there no longer are, so its next Save passes", () => {
    const box = (id: string, field: string, y: number) => ({ id, kind: "field" as const, field, x: 0, y, w: 1, h: 1 });
    const saved: LayoutDoc = {
      ...emptyLayout(),
      ...codeColumnsGrid(blocksOf(["defaults"]), { above: ["defaults"], columns: [], weights: [1] }),
      fieldBoxes: {
        // One grid over every subject: each subject is a card of its own.
        defaults: { grid: { rows: [newRow()] }, boxes: [box("b0", "balance-warning", 0)] },
        reminders: { grid: { rows: [newRow(), newRow(), newRow()] }, boxes: [box("b1", "beo-approval-warning", 0), box("b2", "balance-warning", 1), box("b3", "beo-key-fields", 2)] },
      },
    };
    const read = layoutAsRead("settings.defaults", saved);
    expect(Object.keys(read.fieldBoxes)).toEqual(["reminders"]);
    expect(read.fieldBoxes.reminders.boxes.map((each) => each.id)).toEqual(["b2"]);
    expect(layoutProblems("settings.defaults", read)).toEqual([]);
  });

  it("opens Company settings › Company with the invoice settings off the profile's saved fields: they are the Invoices card's", () => {
    const box = (id: string, field: string, y: number) => ({ id, kind: "field" as const, field, x: 0, y, w: 1, h: 1 });
    const saved: LayoutDoc = {
      ...emptyLayout(),
      ...codeColumnsGrid(blocksOf(["company"]), { above: ["company"], columns: [], weights: [1] }),
      fieldBoxes: { company: { grid: { rows: [newRow(), newRow(), newRow()] }, boxes: [box("b1", "invoice-payment-text", 0), box("b2", "website", 1), box("b3", "invoice-email", 2)] } },
    };
    const read = layoutAsRead("settings.company", saved);
    expect(read.fieldBoxes.company.boxes.map((each) => each.id)).toEqual(["b2"]);
    expect(layoutProblems("settings.company", read)).toEqual([]);
  });

  it("keeps a card the Admin added, beside cards that are gone and in a row of its own", () => {
    const old = saved([["document", "beo-facts"], ["event", "client", "change-log"]]);
    // One among the cards beside the document, one in a new last row.
    const client = old.blocks.findIndex((block) => block.id === "client");
    old.blocks[client] = { ...added("added-1"), x: 0, y: 1, at: 1, sub: 1 };
    old.grid.rows.push({ height: 180, cols: [5000, 5000], merges: [], stacks: [] });
    old.blocks.push({ ...added("added-2"), x: 0, y: 2 }, { kind: "builtin", id: "client", x: 1, y: 2, w: 1, h: 1 });
    const read = layoutAsRead("beo.detail", old);
    expect(ids(read)).toEqual(["at-a-glance", "document", "card", "change-log", "card"]);
    expect(read.blocks.filter((block) => block.kind === "card").map((block) => block.id)).toEqual(["added-1", "added-2"]);
    expect(holes(read)).toEqual([]);
    // The added card's row is its own now.
    expect(read.grid.rows.at(-1)?.cols).toEqual([10000]);
    expect(layoutProblems("beo.detail", read)).toEqual([]);
  });
});

// The lead page's cards were arranged anew as a whole, so an old layout doesn't
// close up around the cards that are gone: it opens as the page's default.
describe("a saved lead page layout from before At a glance and Details", () => {
  const standard = ["at-a-glance", "notes", "communication-log", "emails", "details", "proposal", "duplicates", "history", "payload"];
  const old = (): LayoutDoc => {
    const columns = [["inquiry", "proposal", "communication-log", "history"], ["contact", "source", "salesperson", "notes", "duplicates", "payload"]];
    const doc: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(columns.flat()), { columns, weights: [2, 1] }) };
    const last = doc.grid.rows.length;
    // The Admin's own cards: one in the wide column in place of History, one in a row of its own.
    const history = doc.blocks.findIndex((block) => block.id === "history");
    doc.blocks[history] = { ...added("added-1"), y: 0, at: 0, sub: 3 };
    doc.grid.rows.push({ height: 260, cols: [10000], merges: [], stacks: [] });
    doc.blocks.push({ ...added("added-2"), y: last });
    return doc;
  };

  it("opens with the page's default and the Admin's cards under it, with no empty place", () => {
    const read = layoutAsRead("leads.detail", old());
    expect(read.blocks.map((block) => block.id)).toEqual([...standard, "added-1", "added-2"]);
    expect(read.grid.rows).toHaveLength(6);
    expect(read.grid.rows[1].cols).toHaveLength(2);
    expect(read.grid.rows.at(-1)).toMatchObject({ height: 260, cols: [10000] });
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("leads.detail", read)).toEqual([]);
  });

  it("keeps an added card the Admin deleted deleted, and a card the Admin hid is back in its place", () => {
    const doc = old();
    doc.blocks = doc.blocks.map((block) => block.id === "added-1" ? { ...block, deleted: { at: "2026-01-05T10:00:00.000Z", by: "a0000000-0000-4000-8000-000000000001", name: "Venue rules" } }
      : block.id === "notes" && block.kind === "builtin" ? { ...block, hidden: true } : block) as LayoutDoc["blocks"];
    const read = layoutAsRead("leads.detail", doc);
    expect(read.blocks.filter((block) => !block.deleted).map((block) => block.id)).toEqual([...standard, "added-2"]);
    expect(read.blocks.filter((block) => block.deleted).map((block) => block.id)).toEqual(["added-1"]);
    expect(read.blocks.find((block) => block.id === "notes")).not.toHaveProperty("hidden");
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("leads.detail", read)).toEqual([]);
  });

  it("keeps a layout saved on the page as it is now", () => {
    const now: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(standard), { columns: [["details", "at-a-glance"], ["notes", "proposal"]] }) };
    expect(layoutAsRead("leads.detail", now)).toEqual(now);
  });
});

// A saved event page layout that places a card the page doesn't have opens as
// the page's default.
describe("a saved event page layout with cards the page doesn't have", () => {
  it("opens with the page's default and the Admin's cards under it, with no empty place", () => {
    const columns = [["event-details", "proposal", "kitchen-menu", "production"], ["lead", "client", "event-notes", "venue", "staff"]];
    const old: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(["at-a-glance", ...columns.flat()]), { above: ["at-a-glance"], columns, weights: [2, 1] }), glance: ["staff", "readiness"],
      fieldBoxes: { "event-facts": { boxes: [{ id: "b1", kind: "field", field: "dressCode", x: 0, y: 0, w: 6, h: 2 }] } } };
    old.blocks.push({ ...added("added-1"), y: old.grid.rows.length });
    old.grid.rows.push({ height: 260, cols: [10000], merges: [], stacks: [] });
    const read = layoutAsRead("events.detail", old);
    expect(read.blocks.map((block) => block.id)).toEqual([...codeColumnIds(eventPage.columns), "added-1"]);
    expect(read.glance).toBeUndefined();
    expect(read.fieldBoxes).toEqual({});
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("events.detail", read)).toEqual([]);
  });

  it("keeps a layout saved on the page as it is now", () => {
    const now: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(Object.keys(eventPage.heights)), { columns: [["staff", "at-a-glance"], Object.keys(eventPage.heights).filter((id) => id !== "staff" && id !== "at-a-glance")] }) };
    expect(layoutAsRead("events.detail", now)).toEqual(now);
  });
});

// A person's profile has no At a glance; a saved layout that places it, or a
// card whose content is on Contact and Work, opens as the page's default.
describe("a saved profile layout with cards the page doesn't have", () => {
  const standard = codeColumnIds(staffPage.columns);

  it.each(["at-a-glance", "staff-details", "staff-skills"])("opens with the page's default instead of %s, the Admin's cards under it", (gone) => {
    const old: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf([gone, ...standard]), { above: [gone], ...staffPage.columns }) };
    old.blocks.push({ ...added("added-1"), y: old.grid.rows.length });
    old.grid.rows.push({ height: 260, cols: [10000], merges: [], stacks: [] });
    const read = layoutAsRead("staff.detail", old);
    expect(read.blocks.map((block) => block.id)).toEqual([...standard, "added-1"]);
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("staff.detail", read)).toEqual([]);
  });

  it("keeps a layout saved on the page as it is now", () => {
    const now: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(standard), { columns: [["staff-positions", "staff-facts"], standard.filter((id) => id !== "staff-positions" && id !== "staff-facts")] }) };
    expect(layoutAsRead("staff.detail", now)).toEqual(now);
  });
});

// The person's own notification settings are a card of the profile's grid; they
// were a page grid of their own under it.
describe("saved layouts from before the profile had the Notification Preferences card", () => {
  const preferences = "notification-preferences";
  const drawn = Object.entries(staffPage.heights).map(([id, h]) => ({ id, h, ...(id === preferences && { ownRow: true }) }));

  it("adds the card to a saved profile once, across the page under the rest as saved", () => {
    const before = Object.keys(staffPage.heights).filter((id) => id !== preferences);
    const saved: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(before), { columns: [before.slice(3), before.slice(0, 3)] }) };
    const read = layoutAsRead("staff.detail", saved);
    expect(read).toEqual(saved);
    const shown = withCodeBlocks(read, drawn);
    expect(shown.blocks.slice(0, -1)).toEqual(saved.blocks);
    expect(shown.blocks.at(-1)).toEqual({ kind: "builtin", id: preferences, x: 0, y: saved.grid.rows.length, w: 1, h: 1 });
    expect(shown.grid.rows.slice(0, -1)).toEqual(saved.grid.rows);
    expect(shown.grid.rows.at(-1)!.cols).toEqual([10000]);
    expect(layoutProblems("staff.detail", shown)).toEqual([]);
  });

  it("leaves the card out of a layout saved for the grid it had", () => {
    const saved: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(["preferences"]), { above: ["preferences"], columns: [] }) };
    expect(layoutAsRead("notifications.settings", saved).blocks).toEqual([]);
  });
});

// A saved Operations page layout from when the page had more cards opens as the
// page's default.
describe("a saved Operations page layout with cards the page doesn't have", () => {
  const standard = codeColumnIds(operationsPage.columns);
  // The page as code laid it out before: one card to a row.
  const before = ["event-notes", "beo", "staffing", "tasks", "timeline", "equipment-holds", "rental-requests", "consumable-needs", "trucks", "closeout", "files", "communication-log"];
  const stacked = (cards: string[]): LayoutDoc => ({ ...emptyLayout(), ...codeColumnsGrid(blocksOf(cards), { above: cards, columns: [] }) });

  it("opens with the page's default and the Admin's cards under it, with no empty row", () => {
    const old = stacked(before);
    old.blocks.push({ ...added("added-1"), y: old.grid.rows.length });
    old.grid.rows.push({ height: 260, cols: [10000], merges: [], stacks: [] });
    const read = layoutAsRead("events.operations", old);
    expect(read.blocks.map((block) => block.id)).toEqual([...standard, "added-1"]);
    expect(read.grid.rows.at(-1)!.height).toBe(260);
    expect(holes(read)).toEqual([]);
    expect(layoutProblems("events.operations", read)).toEqual([]);
  });

  it.each(["beo", "staffing", "equipment-holds", "rental-requests", "consumable-needs", "trucks", "closeout", "lead-contact"])("never places %s again, hidden or not", (id) => {
    const old = stacked(["tasks", id]);
    (old.blocks.find((block) => block.id === id) as { hidden?: boolean }).hidden = true;
    expect(layoutAsRead("events.operations", old).blocks.map((block) => block.id)).toEqual(standard);
  });

  it("drops the columns, filters and rows saved for the Tasks card as a table, so it can be saved again", () => {
    const old: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(standard), operationsPage.columns),
      tables: { "events.operations.tasks": { columns: [{ key: "title" }] } } } as LayoutDoc;
    const tasks = old.blocks.find((block) => block.id === "tasks") as Extract<LayoutBlock, { kind: "builtin" }>;
    tasks.data = { filters: [], limit: 5, display: { type: "table", columns: [{ key: "title" }] } };
    expect(layoutProblems("events.operations", old)).toHaveLength(2);
    const read = layoutAsRead("events.operations", old);
    expect(read.tables).toEqual({});
    expect(read.blocks.every((block) => block.kind !== "builtin" || !block.data)).toBe(true);
    expect(read.grid).toEqual(old.grid);
    expect(layoutProblems("events.operations", read)).toEqual([]);
  });

  it("keeps a layout saved on the page as it is now", () => {
    const now: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(standard), { columns: [["timeline", "at-a-glance", "files"], ["tasks", "event-notes", "communication-log"]] }) };
    expect(layoutAsRead("events.operations", now)).toEqual(now);
  });
});

// A recipe's and a menu item's page open with their summary card. A layout
// saved with the cards whose content that card shows opens as the default.
describe("a saved recipe or menu item page layout with cards the page doesn't have", () => {
  const saved = (above: string[], columns: string[][]) => {
    const doc: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf([...above, ...columns.flat()]), { above, columns, weights: [2, 1] }), glance: ["category", "yield"] };
    doc.blocks.push({ ...added("added-1"), y: doc.grid.rows.length });
    doc.grid.rows.push({ height: 260, cols: [10000], merges: [], stacks: [] });
    return doc;
  };

  it.each([
    ["recipes.detail", recipePage, saved(["at-a-glance"], [["dish", "ingredients", "associated-items"], ["tags", "method", "notes", "scale", "photos"]])],
    ["recipes.menu-item", menuItemPage, saved([], [["facts", "notes"], ["photos", "associated-items"]])],
    ["kitchen.event-menu", kitchenBeoPage, saved(["guest-restrictions"], [["menu", "event-notes"], ["drinks"]])],
  ])("opens %s with the page's default and the Admin's card under it, with no empty place", (pageKey, standard, old) => {
    const read = layoutAsRead(pageKey, old);
    expect(read.blocks.map((block) => block.id)).toEqual([...codeColumnIds(standard.columns), "added-1"]);
    expect(read.glance).toBeUndefined();
    expect(holes(read)).toEqual([]);
    expect(layoutProblems(pageKey, read)).toEqual([]);
  });

  it("keeps a layout saved on the page as it is now", () => {
    const now: LayoutDoc = { ...emptyLayout(), ...codeColumnsGrid(blocksOf(Object.keys(recipePage.heights)), { columns: [["notes", "at-a-glance"], ["ingredients", "method", "associated-items"]] }), glance: ["category", "yield"] };
    expect(layoutAsRead("recipes.detail", now)).toEqual(now);
  });
});

// The page is one table: the cards around it, and the form boxes saved for one of
// them, leave no gap and keep the layout from being refused when it is saved again.
it("reads a Company Settings › Staff layout that still has the invitation and time tracking cards", () => {
  const row = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  const at = (id: string, y: number): LayoutBlock => ({ kind: "builtin", id, x: 0, y, w: 1, h: 1 });
  const saved: LayoutDoc = {
    ...emptyLayout(), grid: { rows: [row(200), row(600), row(200)] }, blocks: [at("invite", 0), at("staff-access", 1), at("time-tracking", 2)],
    fieldBoxes: { invite: defaultBoxGrid(["invite-email", "invite-role"]) },
  };
  const read = layoutAsRead("settings.staff", saved);
  expect(read.blocks).toEqual([at("staff-access", 0)]);
  expect(read.grid.rows).toEqual([row(600)]);
  expect(read.fieldBoxes).toEqual({});
  expect(layoutProblems("settings.staff", read)).toEqual([]);
});
