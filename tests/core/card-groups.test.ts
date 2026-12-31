import { describe, expect, it } from "vitest";
import manifest from "../../shared/generated/live-edit-keys.json";
import { cardsSwipeOnPhone, isToolbarBlock, stackedOnPhone, type LayoutBlock } from "../../shared/layout";
import { codeColumnsGrid, newLine, newRow, viewGrid, type CodeColumns, type PageGridSpec } from "../../shared/page-grid";
import { eventPage, leadPage } from "../../shared/page-layout-defaults";
import { cardGroups, openAfterChange, shownDots, wrap } from "../../src/app/live-edit/carousel/card-groups";

// Which cards share a carousel on a phone, and the order they come round in.
const isCard = (block: LayoutBlock) => block.id !== "at-a-glance" && !(block.kind === "text" && block.variant !== "note");
const groupsOf = (grid: PageGridSpec, items: LayoutBlock[], byColumn = true) =>
  cardGroups(grid, items, { byColumn, isCard }).map((group) => (group.kind === "plain" ? group.id : group.ids));
// A page's code default, with only the cards it draws this time.
const defaultGroups = (columns: CodeColumns, drawn: string[]) => {
  const { grid, blocks } = codeColumnsGrid(drawn.map((id) => ({ id, h: 8 })), columns);
  return groupsOf(grid, blocks);
};
const card = (id: string, place: Partial<LayoutBlock>) => ({ kind: "builtin", id, x: 0, y: 0, w: 1, h: 1, ...place }) as LayoutBlock;

describe("the carousels of a record page", () => {
  it("has one for each column, in the columns' order, under At a glance", () => {
    expect(defaultGroups(leadPage.columns, ["at-a-glance", "notes", "communication-log", "emails", "details", "proposal"]))
      .toEqual(["at-a-glance", ["notes", "communication-log", "emails"], ["details", "proposal"]]);
  });

  it("shares one between full-width cards that follow each other", () => {
    expect(defaultGroups(leadPage.columns, ["at-a-glance", "notes", "emails", "details", "proposal", "history", "payload"]).at(-1)).toEqual(["history", "payload"]);
    // An event's marketing cards, side by side under its columns, and its money.
    expect(defaultGroups(eventPage.columns, Object.keys(eventPage.heights)))
      .toEqual(["at-a-glance", ["event-notes", "guest-restrictions", "kitchen-menu"], ["staff", "pull-list"], ["poster", "canva-designs", "influencers", "financials"]]);
    // Also when the two that show are as wide as the columns.
    expect(defaultGroups(eventPage.columns, ["at-a-glance", "event-notes", "guest-restrictions", "staff", "pull-list", "poster", "influencers", "financials"]))
      .toEqual(["at-a-glance", ["event-notes", "guest-restrictions"], ["staff", "pull-list"], ["poster", "influencers", "financials"]]);
  });

  it("leaves a card alone in its column by itself", () => {
    const venue = { above: ["at-a-glance", "event-history"], columns: [["venue-facts", "floor-plans"], ["venue-contacts"]], weights: [2, 1] };
    expect(defaultGroups(venue, ["at-a-glance", "event-history", "venue-facts", "floor-plans", "venue-contacts"]))
      .toEqual(["at-a-glance", ["event-history"], ["venue-facts", "floor-plans"], ["venue-contacts"]]);
    // Two columns of one card are both plain.
    expect(defaultGroups({ columns: [["note"], ["linked-records"]] }, ["note", "linked-records"])).toEqual([["note"], ["linked-records"]]);
    // The only column with anything in it doesn't run on into the cards under it.
    expect(defaultGroups(leadPage.columns, ["at-a-glance", "notes", "emails", "history", "payload"])).toEqual(["at-a-glance", ["notes", "emails"], ["history", "payload"]]);
  });

  it("follows a saved arrangement: three columns are three carousels, and a moved card changes carousel", () => {
    const stack = (x: number, count: number) => ({ x, w: 1, rows: Array.from({ length: count }, () => newLine()) });
    const grid = (counts: number[]): PageGridSpec => ({ rows: [newRow(), { ...newRow([4000, 3000, 3000]), stacks: counts.map((count, x) => stack(x, count)) }] });
    const column = (at: number, ids: string[]) => ids.map((id, sub) => card(id, { y: 1, at, sub }));
    const glance = card("at-a-glance", {});
    expect(groupsOf(grid([2, 2, 2]), [glance, ...column(2, ["e", "f"]), ...column(0, ["a", "b"]), ...column(1, ["c", "d"])]))
      .toEqual(["at-a-glance", ["a", "b"], ["c", "d"], ["e", "f"]]);
    expect(groupsOf(grid([1, 3, 2]), [glance, ...column(0, ["a"]), ...column(1, ["c", "b", "d"]), ...column(2, ["e", "f"])]))
      .toEqual(["at-a-glance", ["a"], ["c", "b", "d"], ["e", "f"]]);
  });

  it("reads rows with the same columns as those columns going on", () => {
    const rows = { rows: [newRow([6000, 4000]), newRow([6000, 4000]), newRow(), newRow([6000, 4000])] };
    const items = [card("a", {}), card("b", { x: 1 }), card("c", { y: 1 }), card("d", { y: 1, x: 1 }), card("wide", { y: 2 }), card("e", { y: 3 }), card("f", { y: 3, x: 1 })];
    // The last row's two cards are no columns beside the real ones above.
    expect(groupsOf(rows, items)).toEqual([["a", "c"], ["b", "d"], ["wide", "e", "f"]]);
  });

  it("keeps a heading or a line in its place, with the cards after it in the next carousel", () => {
    const text = (id: string, y: number, variant: string) => ({ kind: "text", variant, text: id, id, x: 0, y, w: 1, h: 1 }) as LayoutBlock;
    const rows = { rows: Array.from({ length: 6 }, () => newRow()) };
    const items = [card("a", {}), card("b", { y: 1 }), text("money", 2, "heading"), card("c", { y: 3 }), text("note", 4, "note"), text("line", 5, "divider")];
    expect(groupsOf(rows, items)).toEqual([["a", "b"], "money", ["c", "note"], "line"]);
    expect(groupsOf(rows, items, false)).toEqual([["a", "b"], "money", ["c", "note"], "line"]);
  });
});

it("any other page has one carousel for all its cards, row by row, without the ones left out", () => {
  const grid = { rows: [newRow([5000, 5000]), newRow([5000, 5000])] };
  const items = [card("d", { y: 1, x: 1 }), card("a", {}), card("c", { y: 1 }), card("b", { x: 1 })];
  expect(groupsOf(grid, items, false)).toEqual([["a", "b", "c", "d"]]);
  const view = viewGrid(grid, items, items.filter((item) => item.id !== "b"));
  expect(groupsOf(view.grid, view.items, false)).toEqual([["a", "c", "d"]]);
});

it("goes round past the last card and before the first", () => {
  expect([wrap(2, 1, 3), wrap(0, -1, 3), wrap(1, 1, 3), wrap(0, -1, 2), wrap(1, 1, 2), wrap(0, -7, 3)]).toEqual([0, 2, 2, 1, 0, 2]);
});

it("keeps the open card when others come and go, and opens the next one when it goes", () => {
  expect(openAfterChange(["a", "b", "c"], ["x", "a", "b", "c"], "b")).toBe("b");
  expect(openAfterChange(["a", "b", "c"], ["b"], "b")).toBe("b");
  expect(openAfterChange(["a", "b", "c", "d"], ["a", "d"], "b")).toBe("d");
  // The one after the last is the first.
  expect(openAfterChange(["a", "b", "c"], ["a", "b"], "c")).toBe("a");
  expect(openAfterChange(["a"], [], "a")).toBeUndefined();
});

it("shows a dot for each of up to eight cards; more shrink at an end that has more", () => {
  const drawn = (count: number, open: number) => shownDots(count, open).map((dot) => `${dot.index}${dot.size[0]}`).join(" ");
  expect(drawn(3, 1)).toBe("0f 1f 2f");
  expect(drawn(8, 7)).toBe("0f 1f 2f 3f 4f 5f 6f 7f");
  expect(drawn(12, 0)).toBe("0f 1f 2f 3f 4f 5f 6s 7t");
  expect(drawn(12, 6)).toBe("2t 3s 4f 5f 6f 7f 8s 9t");
  expect(drawn(12, 11)).toBe("4t 5s 6f 7f 8f 9f 10f 11f");
  // The open card always has a full dot.
  for (let count = 1; count <= 14; count++)
    for (let open = 0; open < count; open++)
      expect(shownDots(count, open).find((dot) => dot.index === open)?.size, `${open} of ${count}`).toBe("full");
});

describe("the pages that swipe", () => {
  const pages = manifest.layout as Record<string, { blocks: string[] }>;
  it("names only pages there are among the ones that stay as they are", () => {
    for (const page of Object.values(stackedOnPhone).flat()) expect(pages, page).toHaveProperty([page]);
    const listed = Object.values(stackedOnPhone).flat();
    expect(new Set(listed).size).toBe(listed.length);
  });
  it("are the Dashboard, the record pages and the other pages of cards", () => {
    const swiped = Object.entries(pages).filter(([page, { blocks }]) => blocks.length > 1 && cardsSwipeOnPhone(page)).map(([page]) => page).sort();
    expect(swiped).toEqual([
      "analytics.clients-venues", "analytics.operations", "analytics.overview", "analytics.sales", "clients.detail", "compensation.earnings",
      "dashboard.home", "documents.overview",
      "events.detail", "events.operations", "help.page", "inventory.detail", "inventory.order-detail", "kitchen.event-menu", "leads.dashboard", "leads.detail",
      "marketing.influencer", "marketing.overview", "notes.doc", "recipes.detail", "recipes.menu-item", "reports.operations", "reports.time", "sales.invoice",
      "sales.overview", "sales.reports", "sales.time-tracking", "sops.detail", "staff.detail", "staffing.my-schedule", "tasks.dashboard", "tasks.detail",
      "vendors.detail", "venues.detail",
    ]);
    for (const page of ["settings.company", "settings.notifications", "imports.log"]) expect(cardsSwipeOnPhone(page)).toBe(false);
    for (const [page, block] of [["reports.operations", "dates"], ["sales.reports", "actions"]]) {
      expect(pages[page].blocks).toContain(block);
      expect(isToolbarBlock(page, block)).toBe(true);
    }
  });
});
