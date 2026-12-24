// @vitest-environment node
import { QueryBuilder } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { clients, tasks } from "../../worker/db/schema";
import { contains } from "../../worker/records/core/text-search";
import { recordNotesSql } from "../../worker/records/notes/record-notes";

// A record's Company notes as SQL, as the query text reads: it names the
// record of the list it sits in wherever it is used, and reads each note with
// one call.
const build = () => new QueryBuilder();
const occurrences = (text: string, part: string) => text.split(part).length - 1;

describe("a record's notes in a query", () => {
  it("names the list's own record in a select list of one table, as in a condition", () => {
    const selected = build().select({ id: clients.id, text: recordNotesSql("client", clients.id) }).from(clients).toSQL().sql;
    const filtered = build().select({ id: tasks.id }).from(tasks).where(contains(recordNotesSql("task", tasks.id), "venue")).toSQL().sql;
    expect(selected).toContain('"notes_docs"."client_id" = "clients"."id"');
    expect(filtered).toContain('"notes_docs"."task_id" = "tasks"."id"');
  });

  it("reads a note's blocks and inline nodes with one call, none inside another", () => {
    const text = build().select({ id: tasks.id }).from(tasks).where(contains(recordNotesSql("task", tasks.id), "venue")).toSQL().sql;
    expect(occurrences(text, "jsonb_path_query_array(")).toBe(1);
    expect(occurrences(text, "jsonb_array_elements(")).toBe(1);
    // No set-returning path query: the planner counts each as a thousand rows.
    expect(text).not.toMatch(/jsonb_path_query\(/);
  });
});
