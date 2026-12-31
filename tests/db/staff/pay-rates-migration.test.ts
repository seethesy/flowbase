import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { TransactionSql } from "postgres";
import { client, people, setUp, startAgain, tearDown } from "./pay-fixture";

// The migrations that turn each person's pay into rates of their own and give
// the positions their pay settings, run over invented rows in a transaction
// that is undone. Technical losing the Staff Pay area is the one after them.
const statements = (ending: string) => readFileSync(`drizzle/${readdirSync("drizzle").find((name) => name.endsWith(ending))}`, "utf8")
  .split("--> statement-breakpoint").map((one) => one.trim()).filter(Boolean);
const rates = statements("_pay_rates.sql");
const technical = statements("_technical_staff_pay.sql");

class Undo extends Error {}
// Runs `work` and undoes everything it did.
const undone = async (work: (tx: TransactionSql) => Promise<void>) => {
  await client.begin(async (tx) => { await work(tx); throw new Undo(); }).catch((error: unknown) => { if (!(error instanceof Undo)) throw error; });
};

beforeAll(setUp);
beforeEach(startAgain);
afterAll(tearDown);

it("keeps every pay row as a rate of the person's own, and matches a second rate to the position its label names", async () => {
  await undone(async (tx) => {
    await tx`insert into staff_pay (staff_full_name, pay_type, rate_cents, rate_unit, second_rate_cents, second_rate_label, created_at) values
      ('casey crew', 'hourly', 2500, 'hour', 2900, 'bartender', '2026-03-05T17:00:00Z'),
      ('Drew Driver', 'per_event', 15000, 'event', 9000, 'Float', '2026-03-06T03:00:00Z'),
      ('Someone Gone', 'salary', 5200000, 'year', null, '', '2026-03-07T17:00:00Z'),
      ('Riley Runner', null, null, null, 1900, '', '2026-03-08T17:00:00Z'),
      ('Sidney Second', 'hourly', null, 'hour', null, '', '2026-03-09T17:00:00Z')`;
    await tx`insert into staff_pay_exceptions (staff_full_name, project, amount_cents, created_at) values ('Casey Crew', 'Warehouse move', 9000, '2026-03-10T17:00:00Z')`;
    for (const statement of rates) await tx.unsafe(statement);
    const rows = await tx`select r.user_id, r.staff_name, v.label as position, r.unplaced_label, r.pay_type, r.rate_cents, r.effective_from::text as "from"
      from staff_rates r left join list_values v on v.id = r.position_id order by r.effective_from, r.position_id nulls first, r.unplaced_label nulls first`;
    expect(rows.map((row) => [row.user_id, row.staff_name, row.position, row.unplaced_label, row.pay_type, row.rate_cents, row.from])).toEqual([
      [people.casey.id, "casey crew", null, null, "hourly", 2500, "2026-03-05"],
      [people.casey.id, "casey crew", "Bartender", null, "hourly", 2900, "2026-03-05"],
      // Late in the evening in New York is still the day before in UTC's March 6.
      [people.drew.id, "Drew Driver", null, null, "per_event", 15000, "2026-03-05"],
      [people.drew.id, "Drew Driver", null, "Float", "per_event", 9000, "2026-03-05"],
      [null, "Someone Gone", null, null, "salary", 5200000, "2026-03-07"],
      [expect.any(String), "Riley Runner", null, "", "hourly", 1900, "2026-03-08"],
      [people.second.id, "Sidney Second", null, null, "hourly", null, "2026-03-09"],
    ].sort((a, b) => String(a[6]).localeCompare(String(b[6]))));
    const [exception] = await tx`select user_id, pay_date::text as pay_date, amount_cents from staff_pay_exceptions`;
    expect(exception).toEqual({ user_id: people.casey.id, pay_date: "2026-03-10", amount_cents: 9000 });
    // The rows they came from stay until a later release drops them.
    expect((await tx`select 1 from staff_pay`).length).toBe(5);
  });
});

it("gives every position a color, and Approves Hours to the captain's alone", async () => {
  await undone(async (tx) => {
    await tx`delete from position_pay`;
    for (const statement of rates) await tx.unsafe(statement);
    const rows = await tx`select v.label, p.color, p.approves_hours from list_values v left join position_pay p on p.position_id = v.id where v.list_key = 'staff_position'`;
    expect(rows.every((row) => row.color)).toBe(true);
    expect(rows.filter((row) => row.approves_hours).map((row) => row.label)).toEqual(["Catering Lead/Captain"]);
  });
});

it("takes Staff Pay from Technical and leaves every other role's as it was", async () => {
  await undone(async (tx) => {
    await tx`insert into role_permissions (role, area, level) values ('technical', 'staff_pay', 'write'), ('technical', 'leads', 'write'), ('sales_manager', 'staff_pay', 'read')
      on conflict (role, area) do update set level = excluded.level`;
    for (const statement of technical) await tx.unsafe(statement);
    const rows = await tx`select role, area, level from role_permissions where (role, area) in (('technical', 'staff_pay'), ('technical', 'leads'), ('sales_manager', 'staff_pay')) order by role, area`;
    expect(rows.map((row) => `${row.role} ${row.area} ${row.level}`)).toEqual(["sales_manager staff_pay read", "technical leads write", "technical staff_pay none"]);
  });
});
