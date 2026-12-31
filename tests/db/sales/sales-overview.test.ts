import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { eventStatusForLead, hasEventAt, type LeadStatus } from "../../../shared/leads";
import type { RunWithDb } from "../../../worker/hono";
import { salesOverviewSchema } from "../../../shared/sales";
import { bookingFacts } from "../../../worker/records/analytics/facts";
import { salesOverview } from "../../../worker/records/sales/sales-overview";
import { baseInvoiceContent } from "../../../shared/document-template";
import { leadDashboard } from "../../../worker/records/leads/lead-dashboard";
import { countingDb } from "../counting-db";

// Sales › Overview: the four tiles and Needs action match the
// records of an invented data set.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const actor = (userId: string, role: Role): Actor => ({ userId, role });
const admin = actor("a7080000-0000-4000-8000-000000000001", "admin");
const sam = actor("a7080000-0000-4000-8000-000000000002", "salesperson");
const call = (who: Actor) => createApp({ withDb, resolveActor: async () => who }).request("/api/sales/overview", {}, { ASSETS: { fetch } });

// Mid-October 2026, New York.
const now = new Date("2026-10-15T16:00:00.000Z");
const day = (date: string) => new Date(`${date}T16:00:00.000Z`);

let n = 0;
// A lead at a status, with its event once it is at Closing or Closed (Pending
// and Confirmed; `finished` for an event that is over).
async function record(options: {
  status: LeadStatus; startsAt: string; closedOn?: string; owner?: string; finished?: boolean;
  proposal?: { totalCents: number };
  contract?: boolean;
}) {
  n += 1;
  const [lead] = await db.insert(s.leads).values({
    eventName: `Record ${n}`, eventDate: options.startsAt, startTime: "12:00", status: options.status, receivedAt: day("2026-10-01"),
    name: `Person ${n}`, email: `person${n}@example.com`, assignedSalespersonId: options.owner ?? null,
  }).returning();
  let event: typeof s.events.$inferSelect | null = null;
  if (hasEventAt(options.status)) {
    [event] = await db.insert(s.events).values({
      title: `Record ${n}`, startsAt: day(options.startsAt), status: options.finished ? "finished" : eventStatusForLead(options.status),
      leadId: lead.id, assignedSalespersonId: options.owner ?? null,
    }).returning();
    await db.update(s.leads).set({ eventId: event.id }).where(eq(s.leads.id, lead.id));
  }
  if (options.closedOn)
    await db.insert(s.leadStatusHistory).values({ leadId: lead.id, fromStatus: "closing", toStatus: "closed", createdAt: day(options.closedOn) });
  if (options.proposal) {
    const [proposal] = await db.insert(s.proposals).values({ leadId: lead.id, title: `Proposal ${n}`, active: true }).returning();
    const [version] = await db.insert(s.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: day("2026-10-01"),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
      pricing: { lines: [], percentRows: [], subtotalCents: options.proposal.totalCents, totalCents: options.proposal.totalCents },
    }).returning();
    await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
    if (options.contract && event)
      await db.insert(s.contracts).values({ eventId: event.id, proposalId: proposal.id, versionId: version.id, signedAt: day("2026-10-02"), clientSigner: "Client", salespersonSigner: "Sales" });
  }
  return { lead, event };
}

const tables = sql`truncate table marketing_orders, invoices, contracts, addendums, event_status_history, lead_status_history, proposal_versions, proposals, payments, payment_schedule_items, audit_log, event_salespeople, lead_salespeople, leads, events cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  n = 0;
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

describe("Sales overview", () => {
  it("adds up the four tiles and lists what needs action, soonest first", async () => {
    // Booked this month at $10,000; one booked last month doesn't count.
    await record({ status: "closed", startsAt: "2026-12-01", closedOn: "2026-10-05", proposal: { totalCents: 1_000_000 }, contract: true });
    await record({ status: "closed", startsAt: "2026-12-02", closedOn: "2026-09-20", proposal: { totalCents: 400_000 }, contract: true });
    // Open proposals: $3,000 waiting on a reply and $2,000 in negotiation; a Lost lead's doesn't count.
    const sent = await record({ status: "p_sent", startsAt: "2026-11-20", proposal: { totalCents: 300_000 } });
    await record({ status: "negotiation", startsAt: "2026-11-25", proposal: { totalCents: 200_000 } });
    await record({ status: "lost", startsAt: "2026-11-26", proposal: { totalCents: 999_999 } });
    // Closing with no signed contract, in 3 days; a Closing one with a contract isn't listed.
    const unsigned = await record({ status: "closing", startsAt: "2026-10-18" });
    await record({ status: "closing", startsAt: "2026-10-19", proposal: { totalCents: 100_000 }, contract: true });
    // Finished with an unpaid invoice: $7,425 less $5,000 paid.
    const { event: finished } = await record({ status: "closed", startsAt: "2026-10-10", finished: true });
    if (!finished) throw new Error("A Closed lead has its event.");
    const [invoice] = await db.insert(s.invoices).values({
      eventId: finished.id, number: "INV-1010", amountTotal: 742500, balanceDue: 742500, method: "zelle", documentId: finished.id,
      content: { lines: [{ id: "food", section: "Catering quote", description: "Dinner", amountCents: 742500 }], adjustments: [], paymentText: "" },
      template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
      eventTitle: finished.title, eventDate: "2026-10-10", clientName: "Example Client", recipient: "",
    }).returning();
    await db.insert(s.payments).values({ eventId: finished.id, method: "zelle", amountCents: 500000, receivedOn: "2026-10-01" });

    const overview = await salesOverview(db, admin, now);
    expect(salesOverviewSchema.parse(overview)).toEqual(overview);
    expect(overview.bookedThisMonth).toEqual({ count: 1, cents: 1_000_000 });
    expect(overview.pipelineCents).toBe(600_000);
    // 8 leads received in the window; Closing or Closed: 3 closed, 2 closing.
    expect(overview.conversion).toEqual({ rate: 5 / 8, leads: 8, converted: 5 });
    // The two Closing leads' events start within 7 days.
    expect(overview.eventsNext7Days).toBe(2);
    expect(overview.needsAction.map((item) => [item.kind, item.id, item.amountCents])).toEqual([
      ["invoice", invoice.id, 242500],
      ["contract", unsigned.event!.id, null],
      ["proposal", expect.any(String), 300_000],
    ]);
    expect(overview.needsAction[2]).toMatchObject({ leadId: sent.lead.id, eventId: null });
    expect(overview.needsAction[1].leadId).toBe(unsigned.lead.id);
  });

  it("reads only this month's bookings when some have no known booking day", async () => {
    await record({ status: "closed", startsAt: "2026-12-01", closedOn: "2026-10-05", proposal: { totalCents: 1_000_000 } });
    await record({ status: "closed", startsAt: "2026-12-02", closedOn: "2026-09-20", proposal: { totalCents: 400_000 } });
    const before = await salesOverview(db, admin, now);
    // Closed with no move to Closed and no contract: Analytics counts these as left out.
    for (let index = 0; index < 3; index += 1) await record({ status: "closed", startsAt: "2026-12-03", proposal: { totalCents: 700_000 } });
    const month = { from: "2026-10-01", to: "2026-10-31" };
    const counted = countingDb(client);
    const bookingReads = async (run: () => Promise<unknown>) => (await counted.during(run)).filter((statement) => statement.includes("min(h.created_at)"));
    const alsoUndated = '"events"."booked_at") is null';
    const [everyBooking] = await bookingReads(async () => { expect((await bookingFacts(counted.db, month)).undatedBookings).toHaveLength(3); });
    expect(everyBooking).toContain(alsoUndated);
    expect(await bookingFacts(db, month, undefined, { undated: false })).toMatchObject({ bookings: [{ date: "2026-10-05", valueCents: 1_000_000 }], undatedBookings: [] });
    let after!: typeof before;
    const reads = await bookingReads(async () => { after = await salesOverview(counted.db, admin, now); });
    expect(reads).toHaveLength(1);
    expect(reads[0]).not.toContain(alsoUndated);
    expect(after.bookedThisMonth).toEqual({ count: 1, cents: 1_000_000 });
    expect(after).toMatchObject({ bookedThisMonth: before.bookedThisMonth, pipelineCents: before.pipelineCents, eventsNext7Days: before.eventsNext7Days, needsAction: before.needsAction });
  });

  it("lists at most 8 and follows a salesperson's own records", async () => {
    for (let index = 0; index < 10; index += 1)
      await record({ status: "closing", startsAt: `2026-11-${String(10 + index).padStart(2, "0")}`, owner: index < 2 ? sam.userId : undefined });
    expect((await salesOverview(db, admin, now)).needsAction).toHaveLength(8);
    const own = await salesOverview(db, sam, now);
    expect(own.needsAction).toHaveLength(2);
    expect(own.conversion?.leads).toBe(2);
  });

  // An invoice of $1,000 on a finished event, with what was paid on it.
  async function invoice(startsAt: string, paidCents: number, values: Partial<typeof s.invoices.$inferInsert> = {}) {
    const { event } = await record({ status: "closed", startsAt, finished: true, owner: sam.userId });
    await db.insert(s.invoices).values({
      eventId: event!.id, number: `INV-${n}`, amountTotal: 100_000, balanceDue: 100_000 - paidCents, method: "zelle", documentId: event!.id,
      content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
      eventTitle: event!.title, eventDate: startsAt, clientName: `Client ${n}`, recipient: "", ...values,
    });
    if (paidCents) await db.insert(s.payments).values({ eventId: event!.id, method: "zelle", amountCents: paidCents, receivedOn: startsAt });
    return event!.id;
  }

  it("lists the soonest unpaid invoices by what is owed now, leaving out paid ones and ones that need lines", async () => {
    await invoice("2026-09-01", 100_000, { status: "paid" });
    await invoice("2026-09-02", 0, { needsLines: true });
    // Paid in full by its payments, though its stored status and balance say otherwise.
    await invoice("2026-09-03", 100_000, { balanceDue: 100_000 });
    const unpaid: string[] = [];
    for (let index = 0; index < 10; index += 1) unpaid.push(await invoice(`2026-10-${20 - index}`, 10_000));
    for (const who of [admin, sam]) {
      const { needsAction } = await salesOverview(db, who, now);
      expect(needsAction.map((item) => [item.kind, item.eventId, item.amountCents])).toEqual(
        unpaid.reverse().slice(0, 8).map((id) => ["invoice", id, 90_000]));
      unpaid.reverse();
    }
  });

  it("converts as the lead dashboard's totals do, in the same number of queries however many invoices there are", async () => {
    const counted = countingDb(client);
    await invoice("2026-10-10", 0);
    const before = await counted.during(() => salesOverview(counted.db, admin, now));
    for (const date of ["2026-10-11", "2026-10-12", "2026-10-13"]) await invoice(date, 100_000, { status: "paid" });
    await record({ status: "p_sent", startsAt: "2026-11-20" });
    const after = await counted.during(() => salesOverview(counted.db, admin, now));
    expect(after).toHaveLength(before.length);
    // None of the dashboard's breakdowns by source, channel, status or salesperson.
    expect(after.filter((query) => /from "leads".* group by/.test(query))).toEqual([]);
    const { totals } = await leadDashboard(db, admin, { from: "2026-07-18", to: "2026-10-15" }, now);
    expect((await salesOverview(db, admin, now)).conversion).toMatchObject({ leads: totals.leads });
    expect(totals.leads).toBe(5);
  });

  it("answers 403 for a role without Leads read", async () => {
    expect((await call(actor("a7080000-0000-4000-8000-000000000003", "staff"))).status).toBe(403);
    expect((await call(admin)).status).toBe(200);
  });
});
