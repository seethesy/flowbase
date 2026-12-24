import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { z } from "zod";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { journeyReportSchema, replyTimesReportSchema } from "../../../shared/sales-reports";
import type { RunWithDb } from "../../../worker/hono";
import { leadWithJourney, type LeadMoves } from "../../lead-with-journey";

// The Analytics › Sales reports through the real API and database: which leads
// each counts, for whom, and what its filters change.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: "c1200000-0000-4000-8000-000000000001",
  sam: "c1200000-0000-4000-8000-000000000003",
  rae: "c1200000-0000-4000-8000-000000000004",
};
type Who = keyof typeof people;
const roleOf: Record<Who, Role> = { admin: "admin", sam: "salesperson", rae: "salesperson" };
const actor = (who: Who): Actor => ({ userId: people[who], role: roleOf[who] });
const call = (who: Who, report: string, query = "") =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(`/api/analytics/${report}?from=2026-04-01&to=2026-04-30${query}`, {}, { ASSETS: { fetch } });
async function read<S extends z.ZodType>(schema: S, who: Who, report: string, query = ""): Promise<z.output<S>> {
  const response = await call(who, report, query);
  expect(response.status, await response.clone().text()).toBe(200);
  return schema.parse(await response.json());
}

const tables = sql`truncate table lead_status_history, lead_salespeople, proposal_mappings, proposal_versions, proposals, leads, events, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@sales-reports.example`, name, role: roleOf[name as Who], mobile: `20255512${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const lead = (at: string, moves?: LeadMoves, values?: Partial<typeof s.leads.$inferInsert>, options?: { imported?: boolean }) =>
  leadWithJourney(db, at, moves, values, options);
// Friday, April 3, 4 PM in New York, and what follows it.
const arrived = "2026-04-03T20:00:00Z";
const booked: LeadMoves = [["pitching", "2026-04-06T14:00:00Z"], ["p_sent", "2026-04-08T14:00:00Z"], ["closing", "2026-04-09T14:00:00Z"], ["closed", "2026-04-13T14:00:00Z"]];

describe("From Inquiry to Booked", () => {
  const journey = (who: Who, query?: string) => read(journeyReportSchema, who, "journey", query);
  const counts = (report: z.output<typeof journeyReportSchema>) => report.stages.map(({ leads, open, lost }) => [leads, open, lost]);

  it("follows each lead received in the period through its status history", async () => {
    await lead(arrived, booked);
    // Reopened and closed again: once at every stage, on the first time there.
    await lead(arrived, [...booked, ["closing", "2026-04-20T14:00:00Z"], ["closed", "2026-04-28T14:00:00Z"]]);
    await lead(arrived, [["p_sent", "2026-04-07T14:00:00Z"]]);
    await lead(arrived, [["lost", "2026-04-07T14:00:00Z"]]);
    // Received the day before, though everything happened in the period; and just after its last midnight.
    await lead("2026-04-01T03:59:00Z", booked);
    await lead("2026-05-01T04:00:00Z");
    await lead(arrived, booked, { archivedAt: new Date() });
    const report = await journey("admin");
    expect(report).toMatchObject({ scope: "all", leads: 4, leftOut: [] });
    expect(counts(report)).toEqual([[4, 0, 1], [3, 0, 0], [3, 1, 0], [2, 0, 0], [2, null, null]]);
    // Friday 4 PM to Monday 10 AM is two working hours; the rest is by the clock.
    // The lead that went straight to Proposal Sent has a time for neither stage.
    expect(report.stages.map(({ medianHours }) => medianHours)).toEqual([null, 2, 48, 24, 96]);
  });

  it("recalculates every count for a lead source, a salesperson and an event type", async () => {
    await lead(arrived, booked, { source: "Bark", assignedSalespersonId: people.sam });
    const shared = await lead(arrived, booked.slice(0, 2), { source: "bark ", assignedSalespersonId: people.rae });
    await db.insert(s.leadSalespeople).values([{ leadId: shared, userId: people.rae, position: 0 }, { leadId: shared, userId: people.sam, position: 1 }]);
    await lead(arrived, booked.slice(0, 1), { source: "Referral", assignedSalespersonId: people.rae, eventType: "Corporate" });
    // The event's type stands before the lead's.
    const typed = await lead(arrived, booked, { source: "", eventType: "Wedding" });
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date("2026-08-01T18:00:00Z"), status: "preparation", leadId: typed, eventType: "Corporate" });

    const all = await journey("admin");
    expect(all.sources).toHaveLength(2);
    expect(counts(all)[0][0]).toBe(4);
    const bark = await journey("admin", "&source=BARK");
    expect(counts(bark)).toEqual([[2, 0, 0], [2, 0, 0], [2, 1, 0], [1, 0, 0], [1, null, null]]);
    expect(bark.stages[4].medianHours).toBe(96);
    // The choices stay whatever is chosen.
    expect(bark.sources).toEqual(all.sources);
    expect(counts(await journey("admin", "&source=Bark&source=Referral"))[0][0]).toBe(3);
    expect(counts(await journey("admin", `&salesperson=${people.sam}`))[0][0]).toBe(2);
    expect(counts(await journey("admin", `&salesperson=${people.rae}&source=Referral`))[0][0]).toBe(1);
    expect(counts(await journey("admin", "&type=corporate"))).toEqual([[2, 0, 0], [2, 1, 0], [1, 0, 0], [1, 0, 0], [1, null, null]]);
  });

  it("counts a salesperson's own leads only, shared ones included", async () => {
    await lead(arrived, booked, { assignedSalespersonId: people.sam });
    const shared = await lead(arrived, [], { assignedSalespersonId: people.rae });
    await db.insert(s.leadSalespeople).values([{ leadId: shared, userId: people.rae, position: 0 }, { leadId: shared, userId: people.sam, position: 1 }]);
    await lead(arrived, booked, { assignedSalespersonId: people.rae });
    const own = await journey("sam");
    expect(own.scope).toBe("own");
    expect(counts(own)).toEqual([[2, 1, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, null, null]]);
    // Asking for someone else's leads shows only the ones they share.
    expect(counts(await journey("sam", `&salesperson=${people.rae}`))[0][0]).toBe(1);
  });

  it("leaves out past records an import made, and internal events' leads, and has no leads in an empty period", async () => {
    await lead(arrived, [["closed", arrived]], {}, { imported: true });
    const internal = await lead(arrived, booked);
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date("2026-08-01T18:00:00Z"), status: "preparation", leadId: internal, internal: true });
    expect(await journey("admin")).toMatchObject({ leads: 0, leftOut: [{ reason: "past_record", count: 1 }] });
  });
});

describe("Booked Rate by First Reply Time", () => {
  const replies = (who: Who, query?: string) => read(replyTimesReportSchema, who, "reply-times", query);
  // The groups with a lead in them.
  const groups = (report: z.output<typeof replyTimesReportSchema>) =>
    report.groups.filter(({ booked: won, lost, open }) => won + lost + open).map(({ group, booked: won, lost, open }) => [group, won, lost, open]);
  const answeredAt = (at: string, end?: LeadMoves[number]): LeadMoves => [["pitching", at], ...(end ? [end] : [])];

  it("groups leads by the working time to their first response", async () => {
    // Friday 4 PM to Monday 10 AM: two working hours.
    await lead(arrived, answeredAt("2026-04-06T14:00:00Z", ["closed", "2026-04-20T14:00:00Z"]));
    await lead(arrived, answeredAt("2026-04-03T20:59:00Z", ["lost", "2026-04-20T14:00:00Z"]));
    // Answered on Saturday: only Friday's hour counts.
    await lead(arrived, answeredAt("2026-04-04T15:00:00Z"));
    await lead(arrived, answeredAt("2026-04-07T20:00:00Z"));
    await lead(arrived, answeredAt("2026-04-10T20:00:00Z"));
    // Never answered: lost from Inquiry, and still waiting.
    await lead(arrived, [["lost", "2026-04-20T14:00:00Z"]]);
    await lead(arrived);
    const report = await replies("admin");
    expect(report.leads).toBe(7);
    expect(groups(report)).toEqual([
      ["under_1_hour", 0, 1, 0], ["1_to_4_hours", 1, 0, 1], ["1_to_2_days", 0, 0, 1], ["over_2_days", 0, 0, 1], ["not_answered", 0, 1, 1],
    ]);
  });

  it("changes each group's leads with the lead source and the event type", async () => {
    await lead(arrived, answeredAt("2026-04-06T14:00:00Z", ["closed", "2026-04-20T14:00:00Z"]), { source: "Bark" });
    await lead(arrived, answeredAt("2026-04-06T14:00:00Z", ["lost", "2026-04-20T14:00:00Z"]), { source: "Referral" });
    await lead(arrived, [], { source: "Bark", eventType: "Corporate" });
    expect(groups(await replies("admin"))).toEqual([["1_to_4_hours", 1, 1, 0], ["not_answered", 0, 0, 1]]);
    expect(groups(await replies("admin", "&source=Bark"))).toEqual([["1_to_4_hours", 1, 0, 0], ["not_answered", 0, 0, 1]]);
    expect(groups(await replies("admin", "&source=Bark&type=Wedding"))).toEqual([["1_to_4_hours", 1, 0, 0]]);
  });

  it("counts a salesperson's own leads only", async () => {
    await lead(arrived, answeredAt("2026-04-06T14:00:00Z"), { assignedSalespersonId: people.sam });
    await lead(arrived, answeredAt("2026-04-06T14:00:00Z"), { assignedSalespersonId: people.rae });
    expect(await replies("sam")).toMatchObject({ scope: "own", leads: 1 });
  });

  it("leaves out a lead answered at a time the app doesn't have", async () => {
    // Lost from Inquiry, then taken up again: its first response was never recorded.
    await lead(arrived, [["lost", "2026-04-06T14:00:00Z"], ["pitching", "2026-04-08T14:00:00Z"]]);
    expect(await replies("admin")).toMatchObject({ leads: 0, leftOut: [{ reason: "no_reply_time", count: 1 }] });
  });
});
