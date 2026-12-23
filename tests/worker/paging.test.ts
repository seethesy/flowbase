// @vitest-environment node
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { keyset, type SortKey } from "../../worker/records/core/paging";

// A cursor is refused before it reaches Postgres when a value can't be what its
// sort key holds.
type Row = { name: string; id: string };
const keys: SortKey<Row>[] = [
  { column: sql`name`, type: "text", of: (row) => row.name },
  { column: sql`id`, type: "uuid", of: (row) => row.id },
];
const cursorOf = (values: unknown[]) => btoa(JSON.stringify(values)).replace(/=+$/, "");
const id = "c1990000-0000-4000-8000-000000000001";

describe("list cursors", () => {
  it("accepts the cursor a page answers with", async () => {
    const { next } = await keyset(keys, { limit: 1 }).page([{ name: "Alder", id }, { name: "Birch", id }]);
    expect(() => keyset(keys, { cursor: next! })).not.toThrow();
    expect(() => keyset(keys, { cursor: cursorOf(["Alder", id.toUpperCase()]) })).not.toThrow();
  });

  it.each(["not-a-uuid", "", `${id}0`, id.replaceAll("-", ""), `${id}'; select 1`, 7, null])("refuses %j as an id with 400", (value) => {
    expect(() => keyset(keys, { cursor: cursorOf(["Alder", value]) })).toThrow(
      expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }),
    );
  });
});
