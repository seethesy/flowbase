import type { LayoutDoc } from "./layout";
import { blockShown, codeColumnsGrid, codeRow, getLine, MAX_GRID_ROWS, newRow, place, type CodeBlock, type CodeColumns } from "./page-grid";

// The code default of a page a saved layout can go back to: its built-in
// blocks with their code heights, and the columns they stand in. The page
// draws from it (each <Block>'s h, and PageGrid's `columns`), and the layout
// reader rebuilds it (worker/records/settings/layout-read.ts), so the two
// can't differ. A layout saved with a block the page no longer has opens with
// this default, the cards an Admin added under it.
export type PageDefault = {
  columns: CodeColumns;
  heights: Record<string, number>;
  // The columns end level: the last card of a shorter one stretches.
  level?: boolean;
};

// A block's code height (its `h`) that never outgrows its content: less than a
// card's title bar, so the card is as tall as what it holds and the next one
// follows at the page's gap.
export const contentHeight = 2;

export const leadPage = {
  columns: {
    above: ["at-a-glance"],
    columns: [["notes", "communication-log", "emails"], ["details", "proposal", "duplicates"]],
    below: ["history", "payload"],
    weights: [2, 1],
  },
  heights: { "at-a-glance": 4, notes: 6, "communication-log": 10, emails: 6, details: 8, proposal: 6, duplicates: 6, history: 2, payload: 2 },
} satisfies PageDefault;

// Two equal columns that end level, then the marketing cards of an event that
// has them side by side, then the money across the page.
export const eventPage = {
  columns: {
    above: ["at-a-glance"],
    columns: [["event-notes", "guest-restrictions", "kitchen-menu"], ["staff", "pull-list"]],
    below: [["poster", "canva-designs", "influencers"], "financials"],
    weights: [1, 1],
  },
  heights: {
    "at-a-glance": 4, "event-notes": 6, "guest-restrictions": 3, "kitchen-menu": 10, staff: 10, "pull-list": 6,
    poster: 4, "canva-designs": 4, influencers: 4, financials: 10,
  },
  level: true,
} satisfies PageDefault;

// An event's Operations page: two equal columns that end level, then its files,
// photos and videos across the page.
export const operationsPage = {
  columns: {
    above: ["at-a-glance"],
    columns: [["event-notes", "communication-log"], ["tasks", "timeline"]],
    below: ["files"],
    weights: [1, 1],
  },
  heights: { "at-a-glance": 4, "event-notes": 6, "communication-log": 10, tasks: 10, timeline: 6, files: 8 },
  level: true,
} satisfies PageDefault;

// A recipe: its summary card, then the ingredients beside the directions and
// notes, in two equal columns that end level, then its associated items across
// the page.
export const recipePage = {
  columns: { above: ["at-a-glance"], columns: [["ingredients"], ["method", "notes"]], below: ["associated-items"], weights: [1, 1] },
  heights: { "at-a-glance": contentHeight, ingredients: contentHeight, method: contentHeight, notes: contentHeight, "associated-items": contentHeight },
  level: true,
} satisfies PageDefault;

// A menu item: the same summary card, then its associated items beside its
// notes.
export const menuItemPage = {
  columns: { above: ["at-a-glance"], columns: [["associated-items"], ["notes"]], weights: [3, 2] },
  heights: { "at-a-glance": contentHeight, "associated-items": contentHeight, notes: contentHeight },
  level: true,
} satisfies PageDefault;

// An event's Kitchen BEO: the guest restrictions across the page, then the courses
// beside the event's facts, the drinks and the notes. On a phone the cards are one
// under another in the page's own order, the facts before the courses.
export const kitchenBeoPage = {
  columns: { above: ["guest-restrictions"], columns: [["courses"], ["food-ready", "drinks", "event-notes"]], weights: [2, 1] },
  heights: { "guest-restrictions": contentHeight, "food-ready": contentHeight, courses: contentHeight, drinks: contentHeight, "event-notes": contentHeight },
} satisfies PageDefault;

// A person's profile (/staff/<id> and Settings › Profile): what identifies and
// describes them in the wide column, what is written about them in the rail,
// then, on the person's own, how the app reaches them across the page.
export const staffPage = {
  columns: {
    columns: [["staff-facts", "staff-positions", "staff-availability", "completed-tasks"], ["staff-notes", "staff-proposal"]],
    below: ["notification-preferences"],
    weights: [2, 1],
  },
  heights: {
    "staff-facts": 6, "staff-positions": 6, "staff-availability": 10, "completed-tasks": 8, "staff-notes": 10, "staff-proposal": 6,
    "notification-preferences": 18,
  },
} satisfies PageDefault;

export const pageDefaults: Record<string, PageDefault> = {
  "leads.detail": leadPage, "events.detail": eventPage, "events.operations": operationsPage, "staff.detail": staffPage,
  "recipes.detail": recipePage, "recipes.menu-item": menuItemPage, "kitchen.event-menu": kitchenBeoPage,
};

// Settings opens with its General card, whose title starts hidden.
export const generalCard = { id: "general", h: 8, titleHidden: true } satisfies CodeBlock;

// The Photos card of Inventory and of Bar Inventory: one row while it is closed.
export const photosBlock = { id: "photos", h: 6 } satisfies CodeBlock;

// Cards that open a page: a layout saved before the page had one gets it in a
// row of its own at the top, and keeps the rest as saved.
export const leadingBlocks: Record<string, CodeBlock> = {
  "inventory.bar": photosBlock, "inventory.list": photosBlock, "settings.notifications": generalCard,
};

// A saved layout put back to the page's default: every built-in in its default
// place, then each card or text an Admin added, in the order it was read, in a
// full-width row of its own at the height it had. One the Admin deleted stays
// deleted, to restore. Field boxes and the chosen At a glance fields go back to
// the default with their cards.
export function resetToDefault(doc: LayoutDoc, { columns, heights }: PageDefault): LayoutDoc {
  const base = codeColumnsGrid(Object.entries(heights).map(([id, h]) => ({ id, h })), columns);
  const rows = [...base.grid.rows];
  const added = doc.blocks
    .filter((block) => block.kind !== "builtin" && blockShown(block))
    .sort((a, b) => a.y - b.y || (a.at ?? a.x) - (b.at ?? b.x) || (a.sub ?? 0) - (b.sub ?? 0) || a.x - b.x)
    .slice(0, MAX_GRID_ROWS - rows.length)
    .map((block) => {
      const height = getLine(doc.grid, block)?.height ?? codeRow(8);
      rows.push(newRow(undefined, height));
      return place(block, { y: rows.length - 1, x: 0, w: 1 });
    });
  const last = { y: rows.length - 1, x: 0, w: 1 };
  const deleted = doc.blocks.filter((block) => block.kind !== "builtin" && block.deleted && !block.removed).map((block) => place(block, last));
  const next = { ...doc, grid: { rows }, blocks: [...base.blocks, ...added, ...deleted], fieldBoxes: {} };
  delete next.glance;
  return next;
}
