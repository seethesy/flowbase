import { describe, expect, it } from "vitest";
import { emptyLayout, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { liveEditRenames, renameLayoutDoc } from "../../shared/live-edit-renames";
import { blockShown, newRow, withCodeBlocks } from "../../shared/page-grid";
import manifest from "../../shared/generated/live-edit-keys.json";

// FLOW-429: the Event page's Details block is three blocks: Event details,
// Notes and the Communication log. A layout saved before keeps Event details
// where Details was; the other two join like any new card (FLOW-849): a
// one-column layout gets a row each at the bottom.
const builtin = (id: string, y: number): LayoutBlock => ({ kind: "builtin", id, x: 0, y, w: 1, h: 1 }) as LayoutBlock;
const saved: LayoutDoc = {
  ...emptyLayout(),
  grid: { rows: [3000, 5000, 2000].map((height) => newRow([10000], height)) },
  blocks: [builtin("lead-contact", 0), builtin("details", 1), builtin("client", 2)],
};
// The page's code blocks, in its order (event-detail.tsx).
const code = ["lead-contact", "event-details", "event-notes", "communication-log", "client"].map((id) => ({ id, h: 12 }));

describe("the Event page's Details cards (FLOW-429)", () => {
  it("renames the saved Details block to Event details", () => {
    expect(liveEditRenames.blocks["events.detail/details"]).toBe("event-details");
  });

  it("shows all three cards on a layout saved before, Event details where Details was (AC2)", () => {
    const merged = withCodeBlocks(renameLayoutDoc("events.detail", saved), code);
    const at = (id: string) => merged.blocks.find((block) => block.id === id);
    expect(at("details")).toBeUndefined();
    expect(at("event-details")).toMatchObject({ x: 0, y: 1 });
    for (const id of ["event-notes", "communication-log"]) expect(at(id) && blockShown(at(id)!)).toBe(true);
    // Each its own row at the bottom, in code order; the saved cards keep their places.
    const order = [...merged.blocks].sort((a, b) => a.y - b.y).map((block) => block.id);
    expect(order).toEqual(["lead-contact", "event-details", "client", "event-notes", "communication-log"]);
    expect(at("client")).toMatchObject({ x: 0, y: 2 });
  });

  it("lists each card as its own block and no block named details (AC4)", () => {
    const blocks = (manifest.layout as Record<string, { blocks: string[] }>)["events.detail"].blocks;
    expect(blocks).toEqual(expect.arrayContaining(["event-details", "event-notes"]));
    expect(blocks).not.toContain("details");
  });
});

// FLOW-452: the Inventory block is its own cards, Equipment holds where
// Inventory was and the others below it (FLOW-487 retired the Bar plan card).
describe("the Event page's Inventory cards (FLOW-452)", () => {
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

// FLOW-489: the pull list is three cards; the Rental Pull List keeps the old
// block's place. FLOW-487: the Bar plan block is retired for the Drinks card.
describe("the Event page's pull list and drinks cards (FLOW-487, FLOW-489)", () => {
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
