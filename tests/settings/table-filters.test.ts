import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Actor } from "../../shared/access";
import { emptyLayout, layoutDocSchema, layoutProblems, type LayoutDoc } from "../../shared/layout";
import {
  filterControl,
  filterRows,
  filterValueActive,
  rowMatches,
  tableWhereParam,
  tableWhereSchema,
  type TableFilterValue,
} from "../../shared/table-filters";
import { tableWhereSql } from "../../worker/card-sql";
import { arrangedFilters } from "../../src/components/table-filters";

// Table filters arranged in live edit: the control per field type,
// in-memory matching, the layout checks and the SQL a paged list adds.

const userId = "53000000-0000-4000-8000-000000000001";
const other = "53000000-0000-4000-8000-000000000002";
const as = (role: Actor["role"], id = userId): Actor => ({ userId: id, role });

describe("filter controls", () => {
  it("gives each field type its control", () => {
    expect(filterControl("status")).toBe("choices");
    expect(filterControl("boolean")).toBe("yes-no");
    expect(filterControl("date")).toBe("dates");
    expect(filterControl("datetime")).toBe("dates");
    expect(filterControl("person")).toBe("people");
    expect(filterControl("number")).toBe("numbers");
    expect(filterControl("money")).toBe("numbers");
    expect(filterControl("text")).toBe("text");
    expect(filterControl("phone")).toBe("text");
  });
});

describe("matching rows", () => {
  const staff = [
    { id: userId, name: "Ana", status: "active", hasCar: true, drives: null, mobile: "555-0100" },
    { id: other, name: "Ben", status: "pending", hasCar: false, drives: true, mobile: "555-0199" },
  ];
  const names = (values: TableFilterValue[], actor: Actor | null = null) =>
    filterRows(actor, "staff", staff, values).map((row) => row.name);

  it("filters choices, yes/no/not set and text, combined with AND", () => {
    expect(names([{ field: "status", in: ["active"] }])).toEqual(["Ana"]);
    expect(names([{ field: "status", in: ["active", "pending"] }])).toEqual(["Ana", "Ben"]);
    expect(names([{ field: "hasCar", yesNo: "no" }])).toEqual(["Ben"]);
    expect(names([{ field: "drives", yesNo: "unset" }])).toEqual(["Ana"]);
    expect(names([{ field: "name", text: " an" }])).toEqual(["Ana"]);
    expect(names([{ field: "status", in: ["active", "pending"] }, { field: "hasCar", yesNo: "yes" }])).toEqual(["Ana"]);
  });

  it("ignores empty values and unknown fields", () => {
    expect(filterValueActive({ field: "status", in: [] })).toBe(false);
    expect(filterValueActive({ field: "name", text: "  " })).toBe(false);
    expect(names([{ field: "status", in: [] }, { field: "nope", text: "x" }])).toEqual(["Ana", "Ben"]);
    expect(tableWhereParam([{ field: "status", in: [] }])).toBeUndefined();
    expect(JSON.parse(tableWhereParam([{ field: "status", in: ["active"] }])!)).toEqual([{ field: "status", in: ["active"] }]);
  });

  it("doesn't filter on a field the viewer can't read", () => {
    const filter: TableFilterValue[] = [{ field: "mobile", text: "0199" }];
    expect(names(filter, as("admin"))).toEqual(["Ben"]);
    // Part-time staff read only their own mobile number. As Ana, her own row
    // is filtered out and Ben's, unreadable to her, passes.
    expect(names(filter, as("part_time_staff"))).toEqual(["Ben"]);
    // As Ben, his own row is filtered out and Ana's passes.
    expect(names([{ field: "mobile", text: "0100" }], as("part_time_staff", other))).toEqual(["Ana"]);
  });

  it("filters date ranges inclusive by day and money in dollars", () => {
    const row = { createdAt: "2026-11-30T23:30:00.000Z", total: 12_500 };
    const on = (value: TableFilterValue, source: "clients" | "events" = "clients") => rowMatches(null, source, row, value);
    expect(on({ field: "createdAt", from: "2026-11-30", to: "2026-11-30" })).toBe(true);
    expect(on({ field: "createdAt", from: "2026-12-01" })).toBe(false);
    expect(on({ field: "createdAt", to: "2026-11-29" })).toBe(false);
    expect(rowMatches(null, "clients", { createdAt: null }, { field: "createdAt", from: "2026-01-01" })).toBe(false);
  });
});

describe("saved filter setup", () => {
  const withFilters = (tableFilters: LayoutDoc["tableFilters"]): LayoutDoc => ({ ...emptyLayout(), tableFilters });

  it("accepts a known table, filterable fields and unique ids", () => {
    const doc = withFilters({
      "staff.staff-directory": [
        { id: "position" },
        { id: "has-car", hidden: true },
        { id: "f-status", field: "status", label: "Status" },
      ],
    });
    expect(layoutDocSchema.parse(doc).tableFilters).toEqual(doc.tableFilters);
    expect(layoutProblems("staff.list", doc)).toEqual([]);
  });

  it("rejects an unknown table, a field that can't filter and a repeated id", () => {
    const messages = (doc: LayoutDoc) => layoutProblems("staff.list", doc).map((problem) => problem.message);
    expect(messages(withFilters({ "nope.table": [] }))).toContain('Unknown table "nope.table".');
    expect(messages(withFilters({ "staff.staff-directory": [{ id: "f-x", field: "nope" }] }))).toContain(
      'Can\'t filter this table on "nope".',
    );
    expect(messages(withFilters({ "staff.staff-directory": [{ id: "a" }, { id: "a" }] }))).toContain("A filter is listed twice.");
  });

  it("puts the code's filters first when nothing is saved, then keeps the saved order", () => {
    const builtins = [
      { id: "position", name: "All positions" },
      { id: "has-car", name: "Has a car" },
    ];
    expect(arrangedFilters(undefined, builtins)).toEqual([{ id: "position" }, { id: "has-car" }]);
    const saved = [{ id: "f-status", field: "status" }, { id: "has-car", hidden: true as const }, { id: "position" }];
    expect(arrangedFilters(saved, builtins).map((item) => item.id)).toEqual(["f-status", "has-car", "position"]);
  });

  it("puts a built-in the saved setup doesn't list where the code has it", () => {
    const builtins = ["search", "owners", "statuses", "archived"].map((id) => ({ id, name: id }));
    const order = (saved: { id: string; field?: string }[]) => arrangedFilters(saved, builtins).map((item) => item.id);
    // Search heads the bar; Show archived follows the last one, before nothing.
    expect(order([{ id: "statuses" }, { id: "owners" }])).toEqual(["search", "statuses", "owners", "archived"]);
    expect(order([{ id: "search" }, { id: "statuses" }, { id: "f-name", field: "name" }, { id: "archived" }])).toEqual(["search", "owners", "statuses", "f-name", "archived"]);
    // One the code no longer has leaves the list.
    expect(order([{ id: "gone" }, { id: "owners" }, { id: "search" }, { id: "statuses" }, { id: "archived" }])).toEqual(["owners", "search", "statuses", "archived"]);
  });

  it("validates what a list request sends", () => {
    expect(tableWhereSchema.safeParse([{ field: "status", in: ["active"] }]).success).toBe(true);
    expect(tableWhereSchema.safeParse([{ field: "status", op: "is" }]).success).toBe(false);
  });
});

describe("paged lists filter in SQL", () => {
  const dialect = new PgDialect();
  const text = (part: SQL | undefined) => (part ? dialect.sqlToQuery(part) : null);

  it("compiles plain columns and leaves the rest to the in-memory pass", () => {
    const query = text(
      tableWhereSql("clients", [
        { field: "kind", in: ["person"] },
        { field: "name", text: "Acme" },
        { field: "createdAt", from: "2026-11-01", to: "2026-11-30" },
        { field: "status", in: [] },
      ]),
    )!;
    expect(query.sql).toContain('"clients"."kind"::text in ($1)');
    expect(query.sql).toContain("strpos(");
    expect(query.sql).toContain(">=");
    expect(query.sql).toContain("<=");
    expect(query.params).toEqual(["person", "acme", "2026-11-01T00:00:00.000Z", "2026-11-30T23:59:59.999Z"]);
    // Staff have no SQL columns: memory only.
    expect(tableWhereSql("staff", [{ field: "status", in: ["active"] }])).toBeUndefined();
    expect(tableWhereSql("clients", [])).toBeUndefined();
  });
});
