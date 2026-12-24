import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { CardContent } from "../../src/app/live-edit/card-builder";
import { cardConfigSchema, fieldBoxesSchema, type BoxGrid, type CardConfig } from "../../shared/layout";
import { boxGridOf } from "../../shared/page-grid";
import { boxGridDoc, fromBoxGridDoc } from "../../shared/page-grid-edit";
import { organizerShape, setOrganizerColumns, setOrganizerRows, setOrganizerWidths } from "../../shared/organizer-grid";
import { TestAuth } from "../auth-provider";

// An organizer's own grid is edited from its Layout tab (rows,
// columns, exact widths, gap), and its Content tab has one "+ Add" and no
// mini grid editor.

const one: BoxGrid = {
  grid: { rows: [{ height: 54, cols: [10000], merges: [], stacks: [] }] },
  boxes: [{ id: "field-1", kind: "field", field: "name", x: 0, y: 0, w: 1, h: 1 }],
};
const names = (id: string) => ({ "field-1": "Name", "field-2": "Guests" })[id] ?? id;

describe("inside this organizer", () => {
  it("sets Columns to 3 and Rows to 2: a 3 × 2 grid, every box kept", () => {
    const cols = setOrganizerColumns(boxGridDoc(one), 3, names);
    expect(cols.ok).toBe(true);
    const rows = cols.ok ? setOrganizerRows(cols.doc, 2, names) : cols;
    expect(rows.ok).toBe(true);
    if (!rows.ok) return;
    expect(organizerShape(rows.doc.grid)).toEqual({ rows: 2, cols: 3, widths: [3334, 3333, 3333] });
    expect(rows.doc.grid.rows[1].cols).toHaveLength(3);
    expect(rows.doc.blocks).toEqual(one.boxes);
  });

  it("applies 50 / 25 / 25 and refuses widths that don't total 100%", () => {
    const three = setOrganizerColumns(boxGridDoc(one), 3, names);
    if (!three.ok) throw new Error(three.reason);
    const set = setOrganizerWidths(three.doc, [5000, 2500, 2500]);
    expect(set.ok && set.doc.grid.rows[0].cols).toEqual([5000, 2500, 2500]);
    const short = setOrganizerWidths(three.doc, [5000, 2500, 2000]);
    expect(short).toMatchObject({ ok: false, reason: "Column widths must total 100%; these total 95%." });
    expect(setOrganizerWidths(three.doc, [9950, 50])).toMatchObject({ ok: false });
    expect(setOrganizerWidths(three.doc, [5000, 5000])).toMatchObject({ ok: false, reason: expect.stringMatching(/No row has 2 columns/) });
  });

  it("refuses to remove a column or row that holds a box and names it", () => {
    const three = setOrganizerColumns(boxGridDoc(one), 3, names);
    if (!three.ok) throw new Error(three.reason);
    const doc = { ...three.doc, blocks: [...three.doc.blocks, { id: "field-2", kind: "field" as const, field: "guests", x: 2, y: 0, w: 1, h: 1 }] };
    const fewer = setOrganizerColumns(doc, 2, names);
    expect(fewer).toMatchObject({ ok: false, reason: "Move Guests out of column 3 of row 1 first." });
    const two = setOrganizerRows(doc, 2, names);
    if (!two.ok) throw new Error(two.reason);
    const moved = { ...two.doc, blocks: two.doc.blocks.map((box) => (box.id === "field-2" ? { ...box, y: 1 } : box)) };
    expect(setOrganizerRows(moved, 1, names)).toMatchObject({ ok: false, reason: expect.stringMatching(/Move Guests out of row 2 first/) });
    expect(setOrganizerRows(moved, 0, names)).toMatchObject({ ok: false });
  });

  it("keeps the gap through the grid operations, the schema and the saved display", () => {
    const spacious: BoxGrid = { ...one, gap: "spacious" };
    const doc = boxGridDoc(spacious);
    const cols = setOrganizerColumns(doc, 2, names);
    expect(cols.ok && fromBoxGridDoc(cols.doc).gap).toBe("spacious");
    expect(boxGridOf(spacious).gap).toBe("spacious");
    expect(fieldBoxesSchema.safeParse(spacious).success).toBe(true);
    expect(fieldBoxesSchema.safeParse({ ...one, gap: "huge" }).success).toBe(false);
    expect(cardConfigSchema.safeParse({ title: "", source: { type: "record" }, filters: [], limit: 5, display: { type: "boxes", ...spacious } }).success).toBe(true);
  });
});

describe("the organizer's Content tab", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.mocked(fetch).mockImplementation(async () => Response.json([]));
  });

  const boxes: CardConfig = cardConfigSchema.parse({
    title: "Facts",
    source: { type: "list", list: "events" },
    filters: [],
    limit: 5,
    display: { type: "boxes", grid: { rows: [{ height: 54, cols: [5000, 5000], merges: [] }] }, boxes: [{ id: "field-1", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 }] },
  });

  it("has exactly one + Add and no grid editor or Add text menus; + Add fills the first empty cell", () => {
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <TestAuth role="admin">
          <MemoryRouter>
            <CardContent card={boxes} recordSource={null} onChange={onChange} />
          </MemoryRouter>
        </TestAuth>
      </QueryClientProvider>,
    );
    const content = screen.getByRole("group", { name: "Card Content" });
    expect(within(content).getAllByRole("button", { name: "+ Add" })).toHaveLength(1);
    expect(within(content).queryByRole("group", { name: "Box layout" })).toBeNull();
    expect(within(content).queryByRole("combobox", { name: /Add Text|Add Field or text/ })).toBeNull();
    fireEvent.click(within(content).getByRole("button", { name: "+ Add" }));
    fireEvent.click(within(content).getByRole("menuitem", { name: "Text" }));
    const card = onChange.mock.lastCall?.[0] as CardConfig;
    expect(card.display.type === "boxes" && card.display.boxes.find((box) => box.kind === "text")).toMatchObject({ x: 1, y: 0 });
  });
});
