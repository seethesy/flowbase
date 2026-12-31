import { count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../worker/db/client";
import { attachments, events, leads, proposals, tasks, trucks } from "../../../worker/db/schema";
import { FEW, heavyRow, MANY, problemOf, strays, type Asked } from "./rules";
import { madeUpId, StandIn } from "./stand-in-db";

// The rules of read-routes.test.ts on made-up new lists.

const now = new Date("2026-06-30T16:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now }); });
afterAll(() => { vi.useRealTimers(); });

const link = (name: string) => `https://test.storage.supabase.co/files/${name}?X-Amz-Expires=300&X-Amz-Signature=abc`;
type Reason = Parameters<typeof problemOf>[2];

// What the test says of a new route that reads and answers like this.
async function said(read: (db: Db) => PromiseLike<unknown>, { reason = {}, body = "[]" }: { reason?: Reason; body?: string } = {}) {
  const ask = async (rows: number) => {
    const standIn = new StandIn(rows, []);
    await read(standIn.db);
    return { status: 200, body, statements: standIn.statements };
  };
  const asked: Asked[] = [{ query: "", few: await ask(FEW), many: await ask(MANY) }];
  return problemOf("/api/new-list", asked, reason);
}
const nothing = async () => undefined;

describe("a new list", () => {
  it("fails when it reads a whole table, and says what to do", async () => {
    const problem = await said((db) => db.select({ id: leads.id }).from(leads).orderBy(desc(leads.createdAt)));
    expect(problem).toContain('GET /api/new-list reads the whole of leads, which grow with daily work:\nselect "id" from "leads" order by');
    expect(problem).toContain("usePagedList");
    expect(problem).toContain("reasons.ts");
  });

  it.each<[string, (db: Db) => PromiseLike<unknown>, string]>([
    ["joins two with a union", (db) => union(db.select({ id: leads.id }).from(leads), db.select({ id: events.id }).from(events)), "leads and events"],
    ["has a limit of 5,000 rows", (db) => db.select({ id: tasks.id }).from(tasks).limit(5000), "tasks"],
    ["starts in 1970", (db) => db.select({ id: events.id }).from(events).where(gte(events.startsAt, new Date(0))), "events"],
    ["leaves out by a status alone", (db) => db.select({ id: tasks.id }).from(tasks).where(eq(tasks.status, "done")), "tasks"],
    ["names a record or takes any other", (db) => db.select({ id: tasks.id }).from(tasks).where(sql`${tasks.eventId} = ${madeUpId(0)} or ${tasks.eventId} is null`), "tasks"],
    ["counts for each record", (db) => db.select({ id: tasks.eventId, tasks: count() }).from(tasks).groupBy(tasks.eventId), "tasks"],
    ["hangs a growing table on one people set up", (db) => db.select({ id: trucks.id }).from(trucks).leftJoin(leads, eq(leads.source, trucks.name)), "leads"],
    ["says it in plain SQL", (db) => db.select({ id: sql`old.id` }).from(sql`(select l.id from ${leads} l where l.archived_at is null) old`), "leads"],
  ])("fails when it %s", async (_, read, tables) => {
    expect(await said(read)).toContain(`reads the whole of ${tables}, which`);
  });

  it.each<[string, (db: Db) => PromiseLike<unknown>]>([
    ["reads one page and the row after it", (db) => db.select({ id: leads.id }).from(leads).limit(501)],
    ["names its records", (db) => db.select({ id: tasks.id }).from(tasks).where(inArray(tasks.eventId, [madeUpId(0), madeUpId(1)]))],
    ["names them by another record", (db) => db.select({ id: proposals.id }).from(proposals)
      .where(inArray(proposals.leadId, db.select({ id: events.leadId }).from(events).where(eq(events.id, madeUpId(0)))))],
    ["starts less than a year back", (db) => db.select({ id: events.id }).from(events).where(gte(events.startsAt, new Date("2025-08-01T00:00:00Z")))],
    ["adds up to one total", (db) => db.select({ files: count() }).from(attachments)],
    ["adds up to a few fixed groups", (db) => db.select({ status: tasks.status, tasks: count() }).from(tasks).groupBy(tasks.status)],
    ["reads what people set up", (db) => db.select({ id: trucks.id }).from(trucks)],
  ])("passes when it %s", async (_, read) => {
    expect(await said(read)).toBe("");
  });

  it("passes with its reason, and fails with one it doesn't need", async () => {
    expect(await said((db) => db.select({ id: leads.id }).from(leads), { reason: { whole: "Adds up every lead." } })).toBe("");
    expect(await said(nothing, { reason: { whole: "Adds up every lead." } })).toContain("needs no reason under whole any more");
    expect(await said(nothing, { reason: { files: "A gallery." } })).toContain("needs no reason under files any more");
  });

  it("fails with a reason that only puts paging off", async () => {
    const problem = await said((db) => db.select({ id: leads.id }).from(leads), { reason: { whole: "Not paged yet." } });
    expect(problem).toContain('GET /api/new-list gives "Not paged yet." under');
    expect(problem).toContain("useWholeList");
  });

  it("fails when a row carries two file links or a picture", async () => {
    const two = JSON.stringify([{ id: 1, view: link("a"), download: link("b") }]);
    expect(await said(nothing, { body: two })).toContain("GET /api/new-list answers 2 file links in each row.");
    expect(await said(nothing, { body: two, reason: { files: "A gallery." } })).toBe("");
    expect(heavyRow(JSON.stringify({ rows: [{ sizes: [link("a"), link("b")] }] }))).toBe('2 file links in each row of "rows"');
    expect(heavyRow(JSON.stringify([{ preview: "data:image/png;base64,AAAA" }]))).toBe("a picture in each row");
    expect(heavyRow(JSON.stringify([{ url: link("a") }, { url: link("b") }]))).toBe("");
    // One record's own links are no list.
    expect(heavyRow(JSON.stringify({ view: link("a"), download: link("b") }))).toBe("");
  });

  it("fails when its largest page has more file links than a request may sign", async () => {
    const page = (rows: number) => ({ status: 200, body: JSON.stringify(Array.from({ length: rows }, (_, index) => ({ url: link(String(index)) }))), statements: [] });
    const problem = (rows: number) => problemOf("/api/new-list", [{ query: "", few: page(FEW), many: page(MANY), largest: page(rows) }]);
    expect(problem(500)).toContain("GET /api/new-list answers 500 file links in its largest page, and a request signs 300 at most");
    expect(problem(300)).toBe("");
  });

  it("fails when it asks once per row", async () => {
    const problem = await said(async (db) => {
      for (const { id } of await db.select({ id: leads.id }).from(leads).limit(100)) await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.leadId, id));
    });
    expect(problem).toContain('This one repeats:\nselect "id" from "tasks"');
  });

  it("finds names out of order or gone in the lists beside the test", () => {
    expect(strays(["a", "b"], () => true)).toEqual([]);
    expect(strays(["b", "a"], () => true)).toEqual(["b", "a"]);
    expect(strays(["a", "b"], (name) => name === "a")).toEqual(["b"]);
  });
});
