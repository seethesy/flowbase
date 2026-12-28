import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import { DataTable } from "../../src/components/shared";
import { columnWidthPreset, patchColumn, withColumnSettings } from "../../src/components/shared/column-settings";
import { OrganizerTable, withOrganizerColumns } from "../../src/components/organizer-table";
import { ColumnsSection } from "../../src/app/live-edit/table-columns-editor";
import { columnPickerRows } from "../../src/app/live-edit/column-labels";
import type { CodeColumn } from "../../src/app/live-edit/table-layout";
import { fieldRegistry } from "../../shared/fields";
import { columnSchema, COLUMN_WIDTHS, layoutDocSchema, layoutProblems, layoutTables, type LayoutDoc } from "../../shared/layout";

// A column's header, width, alignment and long text; the Columns list (reads
// as the table, no look-alikes, one way to add); and a Table organizer as a
// full DataTable.

let exported: Blob[] = [];
afterEach(() => {
  exported = [];
  vi.restoreAllMocks();
});
// Clicks Export CSV and returns the file's lines.
async function exportLines() {
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    exported.push(blob as Blob);
    return "blob:export";
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(exported[0]);
  });
  return text.replace(/^\ufeff/, "").trimEnd().split("\r\n");
}

describe("column settings", () => {
  it("saves a header, alignment and long text, and refuses anything else", () => {
    expect(columnSchema.parse({ key: "guests", width: 160, header: "Head count", align: "right", longText: "cut" })).toEqual({
      key: "guests",
      width: 160,
      header: "Head count",
      align: "right",
      longText: "cut",
    });
    expect(columnSchema.safeParse({ key: "guests", color: "red" }).success).toBe(false);
    expect(columnSchema.safeParse({ key: "guests", align: "center" }).success).toBe(false);
    expect(columnSchema.safeParse({ key: "guests", longText: "clip" }).success).toBe(false);
    expect(columnSchema.safeParse({ key: "guests", header: "x".repeat(61) }).success).toBe(false);
  });

  it("applies saved settings over the code's own, and a cleared header goes", () => {
    const column: ColumnDef<{ guests: number }> = { id: "guests", header: "Guests", meta: { width: 80, numeric: true } };
    expect(withColumnSettings(column, { key: "guests" }).meta).toEqual({ width: 80, numeric: true });
    expect(withColumnSettings(column, { key: "guests", width: 160, header: " Head count ", align: "left", longText: "wrap" }).meta).toEqual({
      width: 160,
      numeric: true,
      header: "Head count",
      align: "left",
      longText: "wrap",
    });
    expect(patchColumn({ key: "guests", header: "Head count", width: 160 }, { header: "  ", width: undefined })).toEqual({ key: "guests" });
    expect(columnWidthPreset(undefined)).toBe("auto");
    expect(columnWidthPreset(COLUMN_WIDTHS.normal)).toBe("normal");
    expect(columnWidthPreset(173)).toBeNull();
  });

  type Row = { name: string; guests: number; notes: string };
  const rows: Row[] = [
    { name: "Synthetic gala", guests: 120, notes: "A long note about the synthetic gala's late load-in" },
    { name: "Synthetic brunch", guests: 40, notes: "Short" },
  ];
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "name", header: "Event" },
    withColumnSettings<Row>({ accessorKey: "guests", header: "Guests" }, { key: "guests", header: "Head count", align: "left" }),
    withColumnSettings<Row>({ accessorKey: "notes", header: "Notes" }, { key: "notes", longText: "cut", width: 120 }),
  ];

  it("shows and exports the renamed header, aligns and cuts as set", async () => {
    render(
      <MemoryRouter>
        <TestAuth>
          <DataTable data={rows} columns={columns} label="events" exportName="events" />
        </TestAuth>
      </MemoryRouter>,
    );
    expect(screen.getByRole("columnheader", { name: /Head count/ })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: /^Guests/ })).toBeNull();
    // A number column set to Left is no longer right-aligned.
    expect(screen.getByRole("columnheader", { name: /Head count/ }).getAttribute("data-align")).toBe("left");
    const cut = screen.getByText(/A long note/).closest("td")!;
    expect(cut.getAttribute("data-long-text")).toBe("cut");
    expect(cut.getAttribute("title")).toBe(rows[0].notes);
    expect(cut.style.getPropertyValue("--column-width")).toBe("120px");
    const lines = await exportLines();
    expect(lines[0]).toBe("Event,Head count,Notes");
  });
});

// Events › Overview's columns (event-list.tsx, the calendar variant).
const eventCode: CodeColumn[] = [
  { key: "status", header: "Status" },
  { key: "when", header: "Date & Time" },
  { key: "eventType", header: "Event Type", field: "eventType" },
  { key: "title", header: "Event" },
  { key: "client", header: "Client", field: "client" },
  { key: "venue", header: "Venue", field: "venue" },
  { key: "guests", header: "Guests", field: "guestCount" },
  { key: "owner", header: "Owner", field: "assignedSalespersonId" },
  { key: "archive", header: "Archive", hidden: true },
];

describe("the Columns list", () => {
  const mount = (tableKey: string, codeColumns: CodeColumn[], onChange = vi.fn()) => {
    const shown = codeColumns.filter((column) => !column.hidden).map((column) => ({ key: column.key }));
    render(
      <TestAuth>
        <ColumnsSection tableKey={tableKey} columns={shown} codeColumns={codeColumns} custom={false} onChange={onChange} onReset={() => {}} />
      </TestAuth>,
    );
    return { shown, onChange };
  };
  const names = (list: HTMLElement) => within(list).queryAllByRole("checkbox").map((box) => box.getAttribute("aria-label")!.replace(/^Show /, ""));

  it("names every shown column as its header, once each, on Events › Overview", () => {
    mount("events.event-table", eventCode);
    const shown = names(screen.getByRole("list", { name: "Columns" }));
    expect(shown).toEqual(eventCode.filter((column) => !column.hidden).map((column) => column.header));
    const all = [...shown, ...names(screen.getByRole("list", { name: "Not Shown" }))];
    expect(new Set(all.map((name) => name.toLowerCase())).size).toBe(all.length);
    // The fields its code columns show aren't offered again: Event Type is listed once, as its column.
    for (const label of ["Guests (Events)", "Salesperson"]) expect(all).not.toContain(label);
    expect(all.filter((name) => name === "Event Type")).toHaveLength(1);
    expect(all.some((name) => name.includes("("))).toBe(false);
  });

  it("reads a task table's assignee entry as its header", () => {
    mount("tasks.dashboard.table", [
      { key: "done", header: "Done" },
      { key: "title", header: "Task" },
      { key: "assignees", header: "Assignee" },
      { key: "managers", header: "Managers" },
      { key: "actions", header: "Actions" },
    ]);
    expect(names(screen.getByRole("list", { name: "Columns" }))).toContain("Assignee");
    expect(screen.queryByRole("checkbox", { name: "Show Assignees" })).toBeNull();
    // Managers (this table's) and Manager (the field) read alike: each says where it's from.
    expect(screen.getByRole("checkbox", { name: "Show Managers, This table's column" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Show Manager, Tasks field" })).toBeTruthy();
  });

  it("saves Events › Overview's shown columns as a valid column set", () => {
    const doc = layoutDocSchema.parse({ version: 1, tables: { "events.event-table": { columns: eventCode.map(({ key }) => ({ key, header: "Renamed" })) } } }) as LayoutDoc;
    expect(layoutProblems("events.overview", doc)).toEqual([]);
  });

  it("has no + Add column: checking a Not shown entry adds it", () => {
    const { shown, onChange } = mount("events.event-table", eventCode);
    expect(screen.queryByRole("combobox", { name: "Add Column" })).toBeNull();
    expect(screen.queryByText("+ Add column")).toBeNull();
    fireEvent.click(within(screen.getByRole("list", { name: "Not Shown" })).getByRole("checkbox", { name: "Show Archive" }));
    expect(onChange).toHaveBeenLastCalledWith([...shown, { key: "archive" }]);
  });

  it("never leaves two entries reading alike without a hint, on any built-in table", () => {
    for (const [key, table] of Object.entries(layoutTables)) {
      if (!table.source) continue;
      const fields = fieldRegistry[table.source].fields.filter((field) => !table.hiddenFields?.includes(field.key));
      const controls = Object.fromEntries(table.code.map((code) => [code, code]));
      const rows = columnPickerRows({ fields, columns: [], controls, extra: table.code, sourceLabel: fieldRegistry[table.source].label });
      const seen = new Set<string>();
      for (const row of rows) {
        const name = `${row.label.toLowerCase()}|${row.hint ?? ""}`;
        expect(seen.has(name), `${key}: ${row.label}`).toBe(false);
        seen.add(name);
      }
    }
  });
});

describe("a Table organizer", () => {
  const events = Array.from({ length: 10 }, (_, i) => ({
    id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`,
    title: `Synthetic event ${i}`,
    date: `2026-12-${String(i + 10).padStart(2, "0")}`,
    guestCount: 10 * (i + 1),
  }));

  it("draws the full table: sortable headers, Search, rows per page and Export with renamed headers", async () => {
    render(
      <MemoryRouter>
        <TestAuth>
          <OrganizerTable source="events" cardId="card-1" title="Upcoming" rows={events}
            columns={[{ key: "title" }, { key: "guestCount", header: "Head count" }, { key: "date" }]} />
        </TestAuth>
      </MemoryRouter>,
    );
    // The organizer's columns in its order.
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent?.replace(/[↑↓]/g, "").trim())).toEqual(["Event", "Head count", "Date"]);
    // Headers sort, a Search box (more than 8 rows), a pager and Export.
    expect(screen.getByRole("button", { name: /Head count/ })).toBeTruthy();
    expect(screen.getByPlaceholderText("Search")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeTruthy();
    expect(document.querySelector(".table-card")).not.toBeNull();
    // The rename is in the export.
    const lines = await exportLines();
    expect(lines[0]).toBe("Event,Head count,Date");
    expect(lines).toHaveLength(events.length + 1);
  });

  it("saves its columns in its own block", () => {
    const doc = {
      blocks: [
        { kind: "card", id: "card-1", card: { title: "Upcoming", display: { type: "table", columns: [{ key: "title" }] } } },
        { kind: "card", id: "card-2", card: { title: "Other", display: { type: "table", columns: [{ key: "title" }] } } },
      ],
    } as unknown as LayoutDoc;
    const next = withOrganizerColumns(doc, "card-1", [{ key: "title", header: "Name" }]);
    expect((next.blocks[0] as unknown as { card: { display: unknown } }).card.display).toEqual({ type: "table", columns: [{ key: "title", header: "Name" }] });
    expect(next.blocks[1]).toBe(doc.blocks[1]);
  });
});
