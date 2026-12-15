import { describe, expect, it } from "vitest";
import { fieldRegistry } from "../../shared/fields";
import { layoutTables } from "../../shared/layout";
import { columnPickerRows } from "../../src/app/live-edit/column-labels";
import { placePopover } from "../../src/app/live-edit/floating-popover";

describe("Columns menu names", () => {
  it("no source's registry has two fields with one label", () => {
    for (const source of Object.values(fieldRegistry)) {
      const labels = source.fields.map((field) => field.label.toLowerCase());
      expect(new Set(labels).size, source.key).toBe(labels.length);
    }
  });

  it("offers a field once when a code column shows it, and hints entries that read alike", () => {
    const rows = columnPickerRows({
      fields: fieldRegistry.inventory.fields,
      columns: [{ key: "name" }, { key: "onHand" }],
      controls: { onHand: "On hand", categoryId: "Category" },
      extra: ["categoryId"],
      same: { onHand: "totalQuantity" },
      sourceLabel: "Inventory",
    });
    const labels = rows.map((row) => row.label);
    // On hand shows the registry's totalQuantity: one entry, the table's column.
    expect(labels.filter((label) => label === "On hand")).toHaveLength(1);
    expect(rows.some((row) => row.key === "totalQuantity")).toBe(false);
    // Category (the code column) and the old free-text category read alike:
    // each says where it comes from, with no "(Inventory)" suffix.
    expect(rows.filter((row) => row.label === "Category").map((row) => row.hint)).toEqual(["This table's column", "Inventory field"]);
    expect(labels.some((label) => label.includes("("))).toBe(false);
    expect(labels).not.toContain("Legacy category");
  });

  it("hides only fields of the table's own source", () => {
    for (const [key, table] of Object.entries(layoutTables))
      for (const field of table.hiddenFields ?? [])
        expect(Boolean(table.source && fieldRegistry[table.source].fields.some((each) => each.key === field)), `${key}: ${field}`).toBe(true);
    expect(layoutTables["inventory-lists.inventory-list"].hiddenFields).toEqual(["category"]);
    expect(layoutTables["inventory-lists.ingredient-list"].hiddenFields).toEqual(["category"]);
  });

  it("numbers the hints of two code columns with one header", () => {
    const rows = columnPickerRows({ fields: [], columns: [{ key: "a" }, { key: "b" }], controls: { a: "Total", b: "Total" }, extra: [] });
    expect(rows.map((row) => [row.label, row.hint])).toEqual([["Total", "This table's column 1"], ["Total", "This table's column 2"]]);
  });
});

describe("floating popover placement", () => {
  const viewport = { width: 1000, height: 600 };
  it("opens under its button when there is room", () => {
    const at = placePopover({ top: 100, bottom: 130, left: 50, right: 150 }, { width: 260, height: 300 }, viewport, "below");
    expect(at).toMatchObject({ left: 50, top: 134 });
    expect(at.maxHeight).toBeGreaterThanOrEqual(300);
  });
  it("flips above near the bottom of the screen", () => {
    const at = placePopover({ top: 500, bottom: 530, left: 50, right: 150 }, { width: 260, height: 300 }, viewport, "below");
    expect(at.top).toBeUndefined();
    expect(at.bottom).toBe(600 - 496);
    expect(at.maxHeight).toBe(488);
  });
  it("stays inside the right edge", () => {
    const at = placePopover({ top: 100, bottom: 130, left: 900, right: 990 }, { width: 260, height: 100 }, viewport, "below");
    expect(at.left).toBe(1000 - 8 - 260);
  });
  it("caps a long menu to the space below so it scrolls inside", () => {
    const at = placePopover({ top: 100, bottom: 130, left: 50, right: 150 }, { width: 260, height: 2000 }, viewport, "below");
    expect(at.top).toBe(134);
    expect(at.maxHeight).toBe(600 - 8 - 134);
  });
});
