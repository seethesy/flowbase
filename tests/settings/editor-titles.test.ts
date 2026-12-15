import { describe, expect, it } from "vitest";
import {
  blockTableKey,
  layoutDocSchema,
  layoutProblems,
  splitSharedTable,
  tableConfigOf,
  tableOfKey,
  type LayoutDoc,
} from "../../shared/layout";
import { sharedTableBlocks } from "../../shared/layout-editability";
import { organizerTitleBase } from "../../shared/organizers";
import { textBox } from "../../src/app/live-edit/box-editor";

// A Note's one name, and each
// Tasks dashboard card's own table settings.

const doc = (input: Record<string, unknown>): LayoutDoc => layoutDocSchema.parse({ version: 1, ...input });
const PAGE = "tasks.dashboard";
const TABLE = "tasks.dashboard.table";
const columns = [{ key: "done" }, { key: "title" }, { key: "status" }, { key: "actions" }];

describe("a new Note is named once", () => {
  it("a new Note organizer is titled Note, and its note box saves no title of its own", () => {
    expect(organizerTitleBase.note).toBe("Note");
    const box = textBox([], "note");
    expect(box.noteTitle).toBeUndefined();
    expect(box.text).toBe("");
  });
});

describe("one table in several blocks", () => {
  it("the Tasks dashboard's five cards share one table; a table one block holds is not shared", () => {
    expect(sharedTableBlocks(PAGE, TABLE)).toEqual(["all-tasks", "my-tasks", "needs-approval", "needs-delegation", "overseeing"]);
    expect(sharedTableBlocks("staff.list", "staff.staff-directory")).toEqual([]);
  });

  it("each card keeps its settings under its own key; an unshared table keeps its key", () => {
    expect(blockTableKey(PAGE, TABLE, "my-tasks")).toBe(`${TABLE}.my-tasks`);
    expect(blockTableKey(PAGE, TABLE, null)).toBe(TABLE);
    expect(blockTableKey(PAGE, TABLE, "not-a-card")).toBe(TABLE);
    expect(blockTableKey("staff.list", "staff.staff-directory", "list")).toBe("staff.staff-directory");
    expect(tableOfKey(PAGE, `${TABLE}.overseeing`)).toBe(TABLE);
    expect(tableOfKey(PAGE, TABLE)).toBe(TABLE);
    expect(tableOfKey(PAGE, `${TABLE}.nope`)).toBeNull();
    expect(tableOfKey(PAGE, "nope.table")).toBeNull();
  });

  it("settings saved in the older shared form still apply to every card until one changes", () => {
    const saved = doc({ tables: { [TABLE]: { columns, title: "Shared" } } });
    for (const block of sharedTableBlocks(PAGE, TABLE)) expect(tableConfigOf(saved, PAGE, TABLE, block)?.title).toBe("Shared");
  });

  it("the first change splits the shared settings: every card keeps them, the changed one alone moves", () => {
    const saved = doc({ tables: { [TABLE]: { columns, title: "Shared" } } });
    const split = splitSharedTable(saved, PAGE, TABLE);
    expect(split.tables[TABLE]).toBeUndefined();
    for (const block of sharedTableBlocks(PAGE, TABLE)) expect(split.tables[`${TABLE}.${block}`]).toEqual({ columns, title: "Shared" });
    // Renaming My tasks' header and hiding a column there leaves the others as they were.
    const key = blockTableKey(PAGE, TABLE, "my-tasks");
    const changed = { ...split, tables: { ...split.tables, [key]: { columns: columns.filter((column) => column.key !== "status"), title: "Mine" } } };
    expect(tableConfigOf(changed, PAGE, TABLE, "my-tasks")).toMatchObject({ title: "Mine" });
    expect(tableConfigOf(changed, PAGE, TABLE, "my-tasks")?.columns.map((column) => column.key)).not.toContain("status");
    for (const block of ["all-tasks", "needs-approval", "needs-delegation", "overseeing"])
      expect(tableConfigOf(changed, PAGE, TABLE, block)).toEqual({ columns, title: "Shared" });
    // Splitting again changes nothing: each card's own copy wins.
    expect(splitSharedTable(changed, PAGE, TABLE)).toEqual(changed);
  });

  it("a card's own settings are checked as its table's; an unknown block's key is refused", () => {
    const ok = doc({ tables: { [`${TABLE}.my-tasks`]: { columns } } });
    expect(layoutProblems(PAGE, ok)).toEqual([]);
    const unknownField = doc({ tables: { [`${TABLE}.my-tasks`]: { columns: [...columns, { key: "nope" }] } } });
    expect(layoutProblems(PAGE, unknownField)[0].message).toMatch(/Unknown field "nope"/);
    expect(layoutProblems(PAGE, doc({ tables: { [`${TABLE}.nope`]: { columns } } }))[0].message).toMatch(/Unknown table/);
  });
});
