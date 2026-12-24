import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { z } from "zod";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { journeyReportSchema, leadTimesReportSchema, lostReportSchema, replyTimesReportSchema } from "../../../shared/sales-reports";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { RunWithDb } from "../../../worker/hono";
import { figuresReport } from "../../../worker/records/analytics/figures";
import { leadTimesReport, lostReport } from "../../../worker/records/analytics/sales-reports";
import { leadWithJourney, quoteLead, type LeadMoves } from "../../lead-with-journey";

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
  mark: "c1200000-0000-4000-8000-000000000005",
};
type Who = keyof typeof people;
const roleOf: Record<Who, Role> = { admin: "admin", sam: "salesperson", rae: "salesperson", mark: "marketing" };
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
    await db.insert(s.leadSalespeople).values({ leadId: shared, userId: people.sam, position: 1 });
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
    await db.insert(s.leadSalespeople).values({ leadId: shared, userId: people.sam, position: 1 });
    await lead(arrived, booked, { assignedSalespersonId: people.rae });
    const own = await journey("sam");
    expect(own.scope).toBe("own");
    expect(counts(own)).toEqual([[2, 1, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, null, null]]);
    // Asking for someone else's leads shows only the ones they share.
    expect(counts(await journey("sam", `&salesperson=${people.rae}`))[0][0]).toBe(1);
  });

  it("leaves out past records an import made, and internal events' leads, and has no leads in an empty period", async () => {
    await lead(arrived, [["closed", arrived]], {}, { imported: true });
    // The Events sheet's import moves a lead on in the change that adds it.
    await lead(arrived, [["closed", arrived]]);
    const internal = await lead(arrived, booked);
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date("2026-08-01T18:00:00Z"), status: "preparation", leadId: internal, internal: true });
    expect(await journey("admin")).toMatchObject({ leads: 0, leftOut: [{ reason: "past_record", count: 2 }] });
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
    const again: LeadMoves = [["lost", "2026-04-06T14:00:00Z"], ["pitching", "2026-04-08T14:00:00Z"]];
    await lead(arrived, again);
    await lead(arrived, [...again, ["lost", "2026-04-20T14:00:00Z"]]);
    expect(await replies("admin")).toMatchObject({ leads: 0, leftOut: [{ reason: "no_reply_time", count: 2 }] });
  });
});

describe("Lost Business", () => {
  const lost = (who: Who, query?: string) => read(lostReportSchema, who, "lost", query);
  // Each group with a lead in it: how many were lost, for how much, and unquoted.
  const groups = (report: z.output<typeof lostReportSchema>) =>
    report.groups.filter((group) => group.leads).map(({ label, leads, quotedCents, unquoted }) => [label, leads, quotedCents, unquoted]);
  const lostOn = (at: string): LeadMoves => [["pitching", "2026-03-10T14:00:00Z"], ["p_sent", "2026-03-12T14:00:00Z"], ["lost", at]];
  const inApril = lostOn("2026-04-20T14:00:00Z");
  const received = "2026-03-09T14:00:00Z";

  it("counts the leads lost in the period by the day they were lost, each under what was entered", async () => {
    await lead(received, inApril, { lostCategory: "Price", lostCompetitor: "Example Catering", lostBudgetCents: 500_000 });
    await lead(received, inApril, { lostCategory: "price", lostCompetitor: "example catering", eventType: "Corporate" });
    // Lost with only a note is Unknown.
    await lead(received, inApril, { lostReason: "Chose someone else" });
    // The last minute of March and the first of May, in New York.
    await lead(received, lostOn("2026-04-01T03:59:00Z"), { lostCategory: "Price" });
    await lead(received, lostOn("2026-05-01T04:00:00Z"), { lostCategory: "Price" });
    await lead(received, inApril, { archivedAt: new Date() });
    const report = await lost("admin");
    expect(report).toMatchObject({
      scope: "all", budgets: true, leftOut: [],
      totals: { leads: 3, quotedCents: 0, unquoted: 3, budgetCents: 500_000 }, unknown: { reason: 1, competitor: 1, budget: 2 },
    });
    expect(groups(report)).toEqual([["Price", 2, 0, 2], ["", 1, 0, 1]]);
    expect(groups(await lost("admin", "&by=competitor"))).toEqual([["Example Catering", 2, 0, 2], ["", 1, 0, 1]]);
    expect(groups(await lost("admin", "&by=budget"))).toEqual([["5000_to_9999", 1, 0, 1], ["", 2, 0, 2]]);
    expect(groups(await lost("admin", "&by=event_type"))).toEqual([["Wedding", 2, 0, 2], ["Corporate", 1, 0, 1]]);
    expect(groups(await lost("admin", "&type=Corporate"))).toEqual([["price", 1, 0, 1]]);
  });

  it("values a lead once, at its last version before it was lost", async () => {
    const quoted = await lead(received, inApril, { lostCategory: "Price" });
    await quoteLead(db, quoted, [[400_000, "2026-03-11T14:00:00Z"], [450_000, "2026-03-20T14:00:00Z"], [990_000, "2026-04-21T14:00:00Z"]]);
    // Two proposals: the version finished last is the last quote.
    const twice = await lead(received, inApril, { lostCategory: "No Response" });
    await quoteLead(db, twice, [[100_000, "2026-03-25T14:00:00Z"]]);
    await quoteLead(db, twice, [[700_000, "2026-03-11T14:00:00Z"]]);
    // A version with no total is no quote.
    const unpriced = await lead(received, inApril, { lostCategory: "Other", lostBudgetCents: 500_000 });
    await quoteLead(db, unpriced, [[null, "2026-03-20T14:00:00Z"]]);
    const report = await lost("admin");
    expect(groups(report)).toEqual([["Price", 1, 450_000, 0], ["No Response", 1, 100_000, 0], ["Other", 1, 0, 1]]);
    expect(report.totals).toEqual({ leads: 3, quotedCents: 550_000, unquoted: 1, budgetCents: 500_000 });
  });

  it("takes a lead out while it is open again, and counts it on the day it is lost again", async () => {
    await lead(received, [...inApril, ["pitching", "2026-04-22T14:00:00Z"]], { lostCategory: "Price" });
    await lead(received, [...inApril, ["pitching", "2026-04-22T14:00:00Z"], ["lost", "2026-05-06T14:00:00Z"]], { lostCategory: "Price" });
    expect((await lost("admin")).totals.leads).toBe(0);
  });

  it("leaves out a lead imported as Lost, and an internal event's", async () => {
    await lead(received, [["lost", "2026-04-20T14:00:00Z"]], {}, { imported: true });
    await lead("2026-04-20T14:00:00Z", [["lost", "2026-04-20T14:00:00Z"]]);
    const internal = await lead(received, inApril);
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date("2026-08-01T18:00:00Z"), status: "canceled", leadId: internal, internal: true });
    expect(await lost("admin")).toMatchObject({ totals: { leads: 0 }, leftOut: [{ reason: "no_lost_date", count: 2 }] });
  });

  it("counts a salesperson's own leads only, with their budgets", async () => {
    await lead(received, inApril, { assignedSalespersonId: people.sam, lostBudgetCents: 300_000 });
    await lead(received, inApril, { assignedSalespersonId: people.rae, lostBudgetCents: 900_000 });
    expect(await lost("sam", "&by=budget")).toMatchObject({ scope: "own", budgets: true, totals: { leads: 1, budgetCents: 300_000 } });
  });

  it("shows no budget to someone who reads Analytics but not payments", async () => {
    await lead(received, inApril, { lostBudgetCents: 300_000 });
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    try {
      const ask = (by: "reason" | "budget") => lostReport(db, actor("mark"), { from: "2026-04-01", to: "2026-04-30", types: [], by });
      expect(await ask("reason")).toMatchObject({ budgets: false, totals: { leads: 1, budgetCents: null }, unknown: { reason: 1, budget: null } });
      await expect(ask("budget")).rejects.toMatchObject({ status: 403 });
      // Reading only their own leads' reports doesn't change that.
      setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "own" } });
      await expect(ask("budget")).rejects.toMatchObject({ status: 403 });
    } finally {
      setPolicyMatrix(null);
    }
  });
});

describe("Lead Time: Booking to Event", () => {
  const times = (who: Who, query?: string) => read(leadTimesReportSchema, who, "lead-times", query);
  // Booked on April 13 at 10 AM in New York, with its event on an instant.
  const bookedFor = async (startsAt: string, values: Partial<typeof s.leads.$inferInsert> = {}, event: Partial<typeof s.events.$inferInsert> = {}) => {
    const id = await lead(arrived, booked, values);
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date(startsAt), status: "preparation", leadId: id, eventType: "Wedding", ...event });
    return id;
  };

  it("counts the days from the booking to the event in New York, and lists the bookings with none", async () => {
    // Late on April 13 in New York is already April 14 in UTC.
    await bookedFor("2026-04-14T03:00:00Z");
    await bookedFor("2026-04-23T18:00:00Z");
    await bookedFor("2026-07-02T18:00:00Z", {}, { eventType: "Corporate" });
    const undated = await bookedFor("2026-04-20T16:00:00Z", { eventName: "Undated party" }, { dateTbd: true });
    const late = await bookedFor("2026-04-12T18:00:00Z", { eventName: "Late booking" });
    // A canceled, an internal and a deleted event's bookings are none.
    await bookedFor("2026-04-23T18:00:00Z", {}, { status: "canceled" });
    await bookedFor("2026-04-23T18:00:00Z", {}, { internal: true });
    await bookedFor("2026-04-23T18:00:00Z", {}, { archivedAt: new Date() });
    const report = await times("admin");
    expect(report).toMatchObject({
      scope: "all",
      all: { bookings: 3, medianDays: 10, bands: { "0_to_30": 2, "61_to_90": 1 } },
      leftOut: [{ reason: "no_event_date", count: 1 }, { reason: "after_event", count: 1 }],
    });
    expect(report.records).toEqual(expect.arrayContaining([
      { id: undated, name: "Undated party", reason: "no_event_date" }, { id: late, name: "Late booking", reason: "after_event" },
    ]));
    expect(report.records).toHaveLength(2);
    expect(report.groups.map(({ label, bookings, medianDays }) => [label, bookings, medianDays])).toEqual([["Wedding", 2, null], ["Corporate", 1, null]]);
    expect((await times("admin", "&by=season")).groups.map(({ label, bookings }) => [label, bookings])).toEqual([["Spring 2026", 2], ["Summer 2026", 1]]);
    expect((await times("admin", "&type=corporate")).all.bookings).toBe(1);
  });

  it("counts a booking on the day it was first booked, as the Bookings figure does", async () => {
    const reopened = await lead(arrived, [...booked, ["closing", "2026-04-20T14:00:00Z"], ["closed", "2026-05-04T14:00:00Z"]]);
    await db.insert(s.events).values({ title: "Synthetic event", startsAt: new Date("2026-05-13T18:00:00Z"), status: "preparation", leadId: reopened });
    // Imported already Closed: the day it was booked isn't known.
    await lead(arrived, [["closed", arrived]], { eventName: "Old booking" }, { imported: true });
    await lead(arrived, [["closed", arrived]], { eventName: "Old booking on the Events sheet" });
    const report = await times("admin");
    expect(report.all).toMatchObject({ bookings: 1, bands: { "0_to_30": 1 } });
    expect(report.leftOut).toEqual([{ reason: "no_booking_date", count: 2 }]);
    const { figures } = await figuresReport(db, actor("admin"), { from: "2026-04-01", to: "2026-04-30", figures: ["bookings"], types: [] });
    expect(figures.bookings).toMatchObject({ value: 1, leftOut: report.leftOut });
  });

  it("counts a salesperson's own bookings only", async () => {
    await bookedFor("2026-04-23T18:00:00Z", { assignedSalespersonId: people.sam });
    await bookedFor("2026-04-20T16:00:00Z", { assignedSalespersonId: people.sam, eventName: "Sam's party" }, { dateTbd: true });
    await bookedFor("2026-04-20T16:00:00Z", { assignedSalespersonId: people.rae, eventName: "Rae's party" }, { dateTbd: true });
    const own = await times("sam");
    expect(own).toMatchObject({ scope: "own", all: { bookings: 1 }, leftOut: [{ reason: "no_event_date", count: 1 }] });
    expect(own.records.map(({ name }) => name)).toEqual(["Sam's party"]);
  });

  it("names no lead to someone who reads Analytics but no leads", async () => {
    await bookedFor("2026-04-20T16:00:00Z", {}, { dateTbd: true });
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    try {
      expect(await leadTimesReport(db, actor("mark"), { from: "2026-04-01", to: "2026-04-30", types: [], by: "event_type" }))
        .toMatchObject({ leftOut: [{ reason: "no_event_date", count: 1 }], records: [] });
    } finally {
      setPolicyMatrix(null);
    }
  });
});
