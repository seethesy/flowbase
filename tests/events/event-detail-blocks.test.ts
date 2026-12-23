import { describe, expect, it } from "vitest";
import { liveEditRenames } from "../../shared/live-edit-renames";
import { codeColumnsGrid } from "../../shared/page-grid";
import { eventPage } from "../../shared/page-layout-defaults";
import manifest from "../../shared/generated/live-edit-keys.json";

// The event page's default: At a glance, two equal columns, the marketing cards
// side by side, then the money across the page.
describe("the Event page's cards", () => {
  const grid = (ids = Object.keys(eventPage.heights)) => codeColumnsGrid(ids.map((id) => ({ id, h: 8 })), eventPage.columns);
  const at = (id: string, blocks = grid().blocks) => blocks.find((block) => block.id === id);

  it("places Notes and Menu left, Staffing and the pull list right, in columns of one width", () => {
    const { grid: { rows } } = grid();
    expect(rows[1].cols).toEqual([5000, 5000]);
    expect(at("event-notes")).toMatchObject({ y: 1, at: 0, sub: 0 });
    expect(at("kitchen-menu")).toMatchObject({ y: 1, at: 0, sub: 1 });
    expect(at("staff")).toMatchObject({ y: 1, at: 1, sub: 0 });
  });

  it("shares the row between the columns and Financials among the marketing cards", () => {
    const { grid: { rows }, blocks } = grid();
    expect(rows[2].cols).toHaveLength(3);
    expect(["poster", "canva-designs", "influencers"].map((id) => at(id, blocks))).toMatchObject([{ y: 2, x: 0 }, { y: 2, x: 1 }, { y: 2, x: 2 }]);
    expect(at("financials", blocks)).toMatchObject({ y: 3, x: 0, w: 1 });
    // One of them alone has the whole row, and none leaves no row.
    expect(grid(["event-notes", "staff", "poster", "financials"]).grid.rows.map((row) => row.cols.length)).toEqual([2, 1, 1]);
    expect(grid(["event-notes", "staff", "financials"]).grid.rows).toHaveLength(2);
  });

  it("retires the cards whose facts are At a glance's chips", () => {
    for (const id of ["event-details", "proposal", "lead", "client", "venue", "production"]) {
      expect(manifest.layout["events.detail"].blocks).not.toContain(id);
      expect(liveEditRenames.removed.blocks).toContain(`events.detail/${id}`);
    }
  });
});

// The Inventory block is its own cards, Equipment holds where
// Inventory was and the others below it (there is no Bar plan card).
describe("the Event page's Inventory cards", () => {
  const cards = ["equipment-holds", "rental-requests", "consumable-needs"];
  it("moves the inventory cards to Operations and retires their old layout ids", () => {
    expect(liveEditRenames.removed.blocks).toContain("events.detail/inventory");
    const eventBlocks = manifest.layout["events.detail"].blocks;
    const operations = manifest.layout["events.operations"].blocks;
    for (const id of cards) {
      expect(eventBlocks).not.toContain(id);
      expect(operations).toContain(id);
      expect(liveEditRenames.removed.blocks).toContain(`events.detail/${id}`);
    }
  });
});

// The pull list is three cards; the Rental Pull List keeps the old
// block's place. The Bar plan block is retired for the Drinks card.
describe("the Event page's pull list and drinks cards", () => {
  it("renames the saved Pull list block to the Rental Pull List and retires Bar plan", () => {
    expect(liveEditRenames.blocks["events.detail/pull-list"]).toBe("rental-pull-list");
    expect(liveEditRenames.removed.blocks).toContain("events.detail/bar-plan");
  });

  it("lists the three pull list cards and Drinks, and no Pull list or Bar plan block", () => {
    const blocks = (manifest.layout as Record<string, { blocks: string[] }>)["events.detail"].blocks;
    expect(blocks).toEqual(expect.arrayContaining(["rental-pull-list", "bar-pull-list", "misc-pull-list", "drinks"]));
    expect(blocks).not.toContain("pull-list");
    expect(blocks).not.toContain("bar-plan");
  });
});
