import { describe, expect, it } from "vitest";
import { deletableEntities } from "../../shared/deletions";
import { DELETE_COLUMN, layoutDocSchema, layoutProblems, layoutTables, offersDeleteColumn, type LayoutDoc } from "../../shared/layout";

// The Delete column is offered only on tables whose records can be
// deleted (the record types useDeletable supports), and saved only there.
const doc = (input: Record<string, unknown>): LayoutDoc => layoutDocSchema.parse({ version: 1, ...input });

describe("Delete column", () => {
  it("is offered on the inventory, directory and recipe tables, each naming a deletable record type", () => {
    for (const key of ["inventory-lists.ingredient-list", "inventory-lists.inventory-list", "inventory-lists.bar-list", "clients.client-list", "venues.venue-list", "vendors.vendor-list", "staff.staff-directory", "sops.library", "recipes.recipe-list", "leads.inbox.table"])
      expect(offersDeleteColumn(key), key).toBe(true);
    for (const table of Object.values(layoutTables).filter((table) => table.deletable)) expect(deletableEntities).toContain(table.deletable);
  });

  it("isn't offered on tables whose records can't be deleted from them", () => {
    for (const key of ["tasks.dashboard.table", "documents.library", "payroll.pay", "lead-dashboard.by-source", "kitchen-overview.table"])
      expect(offersDeleteColumn(key), key).toBe(false);
  });

  it("saves on a deletable table and is refused on any other", () => {
    const problems = (tableKey: string, columns: { key: string }[]) =>
      layoutProblems("inventory.consumables", doc({ tables: { [tableKey]: { columns } } })).map((problem) => problem.message);
    expect(problems("inventory-lists.ingredient-list", [{ key: "name" }, { key: DELETE_COLUMN }])).toEqual([]);
    expect(problems("tasks.dashboard.table", [{ key: "title" }, { key: DELETE_COLUMN }])).toEqual([
      "This table's rows can't be deleted from it.",
    ]);
  });
});
