import { describe, expect, it } from "vitest";
import { withLocked } from "../../src/app/live-edit/table-layout";

// A task table's Done check, title and Pick up / Delete
// buttons always show, whatever column set was saved.
const code = ["done", "title", "eventTitle", "dueAt", "status", "managers", "actions"].map((key) => ({ key, header: key }));
const keys = (columns: { key: string }[]) => columns.map((column) => column.key);

describe("withLocked", () => {
  it("puts back the first, middle and last locked columns a saved set left out", () => {
    expect(keys(withLocked([{ key: "dueAt" }, { key: "status" }], ["done", "title", "actions"], code)))
      .toEqual(["done", "title", "dueAt", "status", "actions"]);
  });
  it("keeps the first locked column first and the last one last, with their widths", () => {
    const saved = [{ key: "title" }, { key: "actions", width: 200 }, { key: "dueAt" }, { key: "done", width: 40 }, { key: "managers" }];
    expect(withLocked(saved, ["done", "title", "actions"], code))
      .toEqual([{ key: "done", width: 40 }, { key: "title" }, { key: "dueAt" }, { key: "managers" }, { key: "actions", width: 200 }]);
  });
  it("changes nothing for a table without locked columns", () => {
    const saved = [{ key: "status" }];
    expect(withLocked(saved, [], code)).toBe(saved);
  });
});
