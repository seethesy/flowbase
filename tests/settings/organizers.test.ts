import { describe, expect, it } from "vitest";
import { layoutDocSaveSchema, layoutDocSchema, layoutProblems, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { asLatest } from "../../shared/page-grid";
import { layoutNotes } from "../../shared/notes";
import { CONTENT_ORGANIZER_SOURCE, legacyTitleBase, nextTitle, organizerKindOf, titleTaken } from "../../shared/organizers";
import { emptyBoxGrid, insertBoxRow } from "../../src/app/live-edit/box-editor";

// Pages are built from four organizers (Card, Note, Fields,
// Table), content sits in an organizer, and every organizer has a title.
// Saved version 6 layouts convert on read (version 7). Synthetic layouts only.

const row = { height: 300, cols: [5000, 5000], merges: [], stacks: [] };
const v6 = (blocks: unknown[], extra: Record<string, unknown> = {}) =>
  ({ version: 6, grid: { rows: [row, { ...row }] }, blocks, tables: {}, fieldBoxes: {}, ...extra }) as unknown as Parameters<typeof asLatest>[0];
const rowsCard = {
  kind: "card", id: "card-1", x: 0, y: 0, w: 1, h: 1,
  card: {
    title: "", source: { type: "list", list: "events" },
    filters: [{ field: "status", op: "is", value: "booked" }], sort: { field: "date", dir: "desc" }, limit: 7,
    display: { type: "table", columns: [{ key: "title" }, { key: "date", width: 140 }] },
  },
};
const note = {
  kind: "text", id: "note-a", variant: "note", text: "Synthetic prep notes", noteTitle: "Prep", editRoles: ["admin", "sales_manager"],
  x: 1, y: 0, w: 1, h: 1, hidePhone: true, showWhen: [{ field: "status", op: "at_or_after", value: "closing" }], fold: { allowed: true, start: "open" },
};
const heading = { kind: "text", id: "heading-1", variant: "heading", text: "Synthetic welcome", x: 0, y: 1, w: 1, h: 1, style: { font: { size: "large" }, margin: { top: 4, right: 0, bottom: 0, left: 0 } } };
const divider = { kind: "text", id: "divider-1", variant: "divider", text: "", x: 1, y: 1, w: 1, h: 1 };

describe("saved layouts convert to the four organizers", () => {
  const doc = asLatest(v6([rowsCard, note, heading, divider]));
  const block = (id: string) => doc.blocks.find((b) => b.id === id)!;

  it("reads a Rows organizer as a Table with the same columns, filters and sort, and keeps it on save", () => {
    expect(doc.version).toBe(8);
    const table = block("card-1") as Extract<LayoutBlock, { kind: "card" }>;
    expect(organizerKindOf(table)).toBe("table");
    expect(table.card).toMatchObject({ filters: rowsCard.card.filters, sort: rowsCard.card.sort, limit: 7, display: rowsCard.card.display });
    const saved = layoutDocSaveSchema.parse(doc);
    expect(organizerKindOf(saved.blocks.find((b) => b.id === "card-1")!)).toBe("table");
  });

  it("reads a Note element as a Note organizer in place, holding the same doc", () => {
    const organizer = block("note-a") as Extract<LayoutBlock, { kind: "card" }>;
    expect(organizerKindOf(organizer)).toBe("note");
    expect(organizer).toMatchObject({ x: 1, y: 0, hidePhone: true, showWhen: note.showWhen, fold: note.fold });
    expect(organizer.card.display.type).toBe("boxes");
    // The notes doc is named by the item id, which stays the old block's id.
    expect(layoutNotes(doc)).toContainEqual({ itemId: "note-a", text: "Synthetic prep notes", title: "Prep", editRoles: ["admin", "sales_manager"], gone: false });
    // Titled from its doc and hidden, as it showed no title bar before.
    expect(organizer.card.title).toBe("Prep");
    expect(organizer.style?.titleHidden).toBe(true);
  });

  it("converts a layout with both, idempotently, and the result passes the server's checks", () => {
    expect(asLatest(doc)).toEqual(doc);
    expect(layoutDocSchema.parse(doc)).toEqual(doc);
    expect(layoutProblems("events.detail", doc)).toEqual([]);
  });
});

describe("content sits in an organizer", () => {
  const doc = asLatest(v6([heading, divider]));

  it("wraps loose content in a Card on load, keeping its words, look and place; a Divider stays between rows", () => {
    const card = doc.blocks.find((b) => b.id === "heading-1") as Extract<LayoutBlock, { kind: "card" }>;
    expect(organizerKindOf(card)).toBe("card");
    expect(card).toMatchObject({ x: 0, y: 1, style: { titleHidden: true, margin: heading.style.margin } });
    expect(card.card.source).toEqual(CONTENT_ORGANIZER_SOURCE);
    expect(card.card.display.type === "boxes" && card.card.display.boxes).toEqual([
      { id: "heading-1", kind: "heading", text: "Synthetic welcome", style: { font: { size: "large" } }, x: 0, y: 0, w: 1, h: 1 },
    ]);
    expect(doc.blocks.find((b) => b.id === "divider-1")).toMatchObject({ kind: "text", variant: "divider" });
  });

  it("refuses to save content outside an organizer, a field in a Card, and a Note without its doc", () => {
    const loose = { ...doc, blocks: [...doc.blocks, { ...heading, id: "heading-2", x: 0, y: 0 } as LayoutBlock] } as LayoutDoc;
    expect(layoutProblems("dashboard.home", loose)).toContainEqual({ path: "blocks.2", message: "Content must sit in an organizer: put it in a Card." });
    const card = doc.blocks[0] as Extract<LayoutBlock, { kind: "card" }>;
    const display = card.card.display as Extract<typeof card.card.display, { type: "boxes" }>;
    const withField = { ...card, card: { ...card.card, display: { ...display, boxes: [{ ...display.boxes[0], kind: "field" as const, field: "title", text: undefined }] } } };
    expect(layoutProblems("dashboard.home", { ...doc, blocks: [withField, doc.blocks[1]] })).toContainEqual({
      path: "blocks.0.card.display.boxes", message: "A Card or Note holds content, not fields: use a Fields organizer.",
    });
    const emptyNote = { ...card, card: { ...card.card, organizer: "note" as const, display: { ...display, boxes: [] } } };
    expect(layoutProblems("dashboard.home", { ...doc, blocks: [emptyNote] })).toContainEqual({ path: "blocks.0.card.display.boxes", message: "A Note holds its notes doc." });
  });

  it("puts dropped content in a new row at the insertion line, moving the rows below down", () => {
    const container = insertBoxRow(
      { ...emptyBoxGrid(), boxes: [{ id: "text", kind: "text", text: "A", x: 0, y: 0, w: 1, h: 1 }] },
      { id: "button", kind: "button", text: "Go", x: 0, y: 0, w: 1, h: 1 },
      0,
    );
    expect(container.grid.rows).toHaveLength(2);
    expect(container.boxes.map((box) => [box.id, box.y])).toEqual([["text", 1], ["button", 0]]);
  });
});

describe("every organizer has a title", () => {
  it("numbers default titles after the ones a page has", () => {
    expect(nextTitle("Notes", [])).toBe("Notes");
    expect(nextTitle("Notes", ["Notes"])).toBe("Notes 2");
    expect(nextTitle("Card", ["card", "Card 2"])).toBe("Card 3");
  });

  it("gives organizers saved without a title one from their kind and content, hidden", () => {
    const fields = { ...rowsCard, id: "card-2", card: { ...rowsCard.card, title: "Heading", limit: 1, display: { type: "boxes", boxes: [] } } };
    const doc = asLatest(v6([rowsCard, fields], { headers: { "card-3.title": { deleted: { at: "2026-12-01T00:00:00.000Z", by: "admin", name: "x" } } } }));
    const titles = doc.blocks.map((b) => b.kind === "card" && [b.card.title, b.style?.titleHidden]);
    expect(titles).toEqual([["Events", true], ["Event Details", true]]);
    expect(legacyTitleBase({ ...rowsCard.card, source: { type: "related", relation: "tasks" } } as never)).toBe("Tasks");
  });

  it("keeps a visible title and hides one whose heading was deleted before", () => {
    const titled = { ...rowsCard, card: { ...rowsCard.card, title: "Booked events" } };
    const deleted = { deleted: { at: "2026-12-01T00:00:00.000Z", by: "admin", name: "Booked events heading" } };
    const shown = asLatest(v6([titled]));
    expect(shown.blocks[0]).toMatchObject({ card: { title: "Booked events" } });
    expect(shown.blocks[0].style?.titleHidden).toBeUndefined();
    const hidden = asLatest(v6([titled], { headers: { "card-1.title": deleted } }));
    expect(hidden.blocks[0].style?.titleHidden).toBe(true);
    expect(hidden.headers?.["card-1.title"]).toBeUndefined();
  });

  it("refuses a save with an empty title, and finds a title another organizer has", () => {
    const doc = asLatest(v6([rowsCard, { ...rowsCard, id: "card-2", y: 1 }]));
    const cleared = { ...doc, blocks: doc.blocks.map((b, i) => (i === 0 && b.kind === "card" ? { ...b, card: { ...b.card, title: "  " } } : b)) } as LayoutDoc;
    expect(layoutProblems("dashboard.home", cleared)).toContainEqual({ path: "blocks.0.card.title", message: "Give this organizer a title." });
    expect(doc.blocks.map((b) => b.kind === "card" && b.card.title)).toEqual(["Events", "Events 2"]);
    expect(titleTaken(doc.blocks, "card-2", "events")).toBe(true);
    expect(titleTaken(doc.blocks, "card-2", "Events 2")).toBe(false);
  });
});
