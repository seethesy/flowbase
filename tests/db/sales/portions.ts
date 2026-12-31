import { sql } from "drizzle-orm";
import { expect } from "vitest";
import type { DbLike } from "../../../worker/db/client";
import { everyPage } from "../every-page";

// "Event 1", "Event 2" and so on, seven to a day from June 1, 2025: every third
// is `theirs`, the others `mine`.
export const manyEvents = (db: DbLike, count: number, { mine, theirs }: { mine: string; theirs: string }) =>
  db.execute(sql`
    insert into events (title, starts_at, assigned_salesperson_id)
    select 'Event ' || n, timestamptz '2025-06-01 18:00:00Z' + ((n - 1) / 7) * interval '1 day', case when n % 3 = 0 then ${theirs}::uuid else ${mine}::uuid end
    from generate_series(1, ${count}::int) as n
  `);
// In SQL on `events e`: the number in its title.
export const eventNumber = sql.raw("substring(e.title from '[0-9]+$')::int");

// The ids of rows in the order the long lists have: the latest first, then the
// last added, then by id.
export const latestFirst = <Row extends { at: Date | string; createdAt: Date; id: string }>(rows: Row[]) => {
  const later = <Value extends Date | string>(a: Value, b: Value) => (a < b ? 1 : a > b ? -1 : 0);
  return [...rows].sort((a, b) => later(a.at, b.at) || later(a.createdAt, b.createdAt) || later(a.id, b.id)).map((row) => row.id);
};

// Walks a list in its largest pages: every id of `expected` once and in that
// order, only the last page short, the same pages on a second walk. Asked for
// more rows than a page may hold it answers its largest page, and asked for no
// number the first 100.
export async function expectPortions<Row>(ask: (path: string) => Response | Promise<Response>, path: string, largest: number, idOf: (row: Row) => string, expected: string[]) {
  const walked = await everyPage<Row>(ask, `${path}?limit=${largest}`);
  expect(walked.rows.map(idOf)).toEqual(expected);
  expect(walked.pages.map((page) => page.length))
    .toEqual(Array.from({ length: Math.ceil(expected.length / largest) }, (_, index) => Math.min(largest, expected.length - index * largest)));
  expect((await everyPage<Row>(ask, `${path}?limit=${largest}`)).pages).toEqual(walked.pages);
  const sized = async (asked: string) => ((await (await ask(asked)).json()) as Row[]).map(idOf);
  expect(await sized(`${path}?limit=${largest + 700}`)).toEqual(expected.slice(0, largest));
  expect(await sized(path)).toEqual(expected.slice(0, 100));
  return walked;
}
