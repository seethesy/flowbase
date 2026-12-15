import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, migrateLeadPageSize, pageSizeKey, readPageSize, writePageSize } from "../../src/components/shared/page-size";

// Rows per page, remembered per person and per table on this device.
describe("page size storage", () => {
  beforeEach(() => localStorage.clear());

  it("offers 10, 25, 50 and 100, with 25 by default", () => {
    expect(PAGE_SIZES).toEqual([10, 25, 50, 100]);
    expect(DEFAULT_PAGE_SIZE).toBe(25);
    expect(readPageSize("user-1", "inventory-lists.ingredient-list")).toBe(25);
  });

  it("keeps each person's choice per table", () => {
    writePageSize("user-1", "inventory-lists.ingredient-list", 50);
    expect(readPageSize("user-1", "inventory-lists.ingredient-list")).toBe(50);
    expect(readPageSize("user-1", "inventory-lists.inventory-list")).toBe(25);
    expect(readPageSize("user-2", "inventory-lists.ingredient-list")).toBe(25);
    expect(localStorage.getItem(pageSizeKey("user-1", "inventory-lists.ingredient-list"))).toBe("50");
  });

  it("ignores a stored value that isn't one of the sizes", () => {
    localStorage.setItem(pageSizeKey("user-1", "vendors.vendor-list"), "7");
    expect(readPageSize("user-1", "vendors.vendor-list")).toBe(25);
    localStorage.setItem(pageSizeKey("user-1", "vendors.vendor-list"), "junk");
    expect(readPageSize("user-1", "vendors.vendor-list")).toBe(25);
  });

  it("carries an old lead choice into each overview without replacing newer choices", () => {
    localStorage.setItem("flowbase.leads.page-size.user-1", "50");
    migrateLeadPageSize("user-1", "leads.inbox");
    migrateLeadPageSize("user-1", "sales.overview");
    expect(readPageSize("user-1", "leads.inbox")).toBe(50);
    expect(readPageSize("user-1", "sales.overview")).toBe(50);
    writePageSize("user-1", "leads.inbox", 10);
    migrateLeadPageSize("user-1", "leads.inbox");
    expect(readPageSize("user-1", "leads.inbox")).toBe(10);
    expect(readPageSize("user-2", "leads.inbox")).toBe(25);
  });
});
