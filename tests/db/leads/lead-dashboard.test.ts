import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clients, events, proposals, proposalVersions, users } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { EventStatus } from "../../../shared/core-records";
import type { LeadDashboard, LeadIntake, LeadStatus } from "../../../shared/leads";

// Lead dashboard: the numbers match the lead records of a seeded data set.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  sam: "a0000000-0000-4000-8000-000000000003",
  sue: "a0000000-0000-4000-8000-000000000004",
};
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return {
    call: (path: string) => app.request(path, {}, env),
    dashboard: async (query = "?from=2026-10-01&to=2026-10-31") => {
      const response = await app.request(`/api/leads/dashboard${query}`, {}, env);
      expect(response.status).toBe(200);
      return (await response.json()) as LeadDashboard;
    },
  };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const sam = signedInAs(people.sam, "salesperson");
const staff = signedInAs("a0000000-0000-4000-8000-000000000009", "staff");

let n = 0;
async function seed(
  lead: Partial<LeadIntake> & {
    status?: LeadStatus;
    eventStatus?: EventStatus;
    respondedAfterHours?: number;
    salesperson?: string;
    // The record's proposals, each with a current version priced at
    // this total (null: an uploaded version, no pricing); lost ones too.
    proposalTotals?: (number | null)[];
    lostProposalTotal?: number;
  },
) {
  n += 1;
  const { status, eventStatus, respondedAfterHours, salesperson, proposalTotals = [], lostProposalTotal, ...intake } = lead;
  const receivedAt = intake.receivedAt ?? "2026-10-10T15:00:00.000Z";
  const { id } = await createLead(
    db,
    {
      channel: "collector",
      source: "Bark",
      sourceLeadId: `lead-${n}`,
      name: `Person ${n}`,
      email: `person${n}@example.com`,
      receivedAt,
      ...intake,
    },
    { assignedSalespersonId: salesperson },
  );
  // A lead is an Events record: one that went on to be an event has
  // a client and that event's status.
  let clientId: string | null = null;
  if (eventStatus) {
    const [row] = await db
      .insert(clients)
      .values({ name: `Client ${n}`, kind: "person" })
      .returning({ id: clients.id });
    clientId = row.id;
  }
  await db
    .update(events)
    .set({
      status: eventStatus ?? status ?? "inquiry",
      clientId,
      firstRespondedAt:
        respondedAfterHours === undefined
          ? null
          : new Date(Date.parse(receivedAt) + respondedAfterHours * 3_600_000),
    })
    .where(eq(events.id, id));
  const proposalsOf = [
    ...proposalTotals.map((total) => ({ total, stage: "closed" as const })),
    ...(lostProposalTotal === undefined ? [] : [{ total: lostProposalTotal, stage: "lost" as const }]),
  ];
  for (const [index, { total, stage }] of proposalsOf.entries()) {
    const [proposal] = await db.insert(proposals).values({ eventId: id, title: `Proposal ${n}.${index}`, stage }).returning({ id: proposals.id });
    const [version] = await db.insert(proposalVersions).values({
      proposalId: proposal.id,
      number: 1,
      status: "ready",
      completedAt: new Date(receivedAt),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
      pricing: total === null ? null : { lines: [], percentRows: [], subtotalCents: total, totalCents: total },
    }).returning({ id: proposalVersions.id });
    await db.update(proposals).set({ currentVersionId: version.id }).where(eq(proposals.id, proposal.id));
  }
  return id;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  // By salesperson shows names, so Sam and Sue are real users.
  await db.insert(users).values([
    { id: people.sam, email: "sam@flow705.example", name: "Sam Seller", role: "salesperson", mobile: "2025550705", status: "active" as const },
    { id: people.sue, email: "sue@flow705.example", name: "Sue Seller", role: "salesperson", mobile: "2025550706", status: "active" as const },
  ]).onConflictDoNothing();
});
// Cleared before each test and again when the file ends, so no
// rows it wrote reach the next file on this database.
const clearTables = sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`;
beforeEach(async () => {
  await db.execute(clearTables);
  // Budgets no longer count: closed value is proposal totals.
  await seed({ purchased: true, budget: "$50k", eventStatus: "closed", respondedAfterHours: 1, salesperson: people.sam,
    proposalTotals: [1_000_000], lostProposalTotal: 999_999 });
  await seed({ eventStatus: "finished", respondedAfterHours: 3, salesperson: people.sue, proposalTotals: [500_000, 250_000, null] });
  await seed({ budget: "$5,000", salesperson: people.sam, proposalTotals: [300_000] });
  await seed({ source: "Thumbtack", channel: "webhook", status: "pitching", respondedAfterHours: 2, salesperson: people.sue });
  await seed({ source: "Thumbtack", channel: "webhook", status: "lost" });
  // Outside the range.
  await seed({ budget: "$90,000", receivedAt: "2026-09-15T15:00:00.000Z" });
});
afterAll(async () => {
  await db.execute(clearTables);
  await db.delete(users).where(sql`${users.id} in (${people.sam}, ${people.sue})`);
  await client.end();
});

describe("lead dashboard", () => {
  it("matches the underlying lead records", async () => {
    const dashboard = await admin.dashboard();
    expect(dashboard).toMatchObject({ from: "2026-10-01", to: "2026-10-31", scope: "all" });
    expect(dashboard).not.toHaveProperty("averageBudgetCents");
    expect(dashboard.totals).toEqual({
      leads: 5,
      converted: 2,
      conversionRate: 0.4,
      closed: 2,
      // The closed records' proposal totals, $10,000 and
      // $5,000 + $2,500; not their budgets, a lost proposal, an uploaded
      // version or an open record's proposal.
      estimatedClosedCents: 1_750_000,
      medianFirstResponseSeconds: 7_200,
      awaitingAction: 1,
      purchased: 1,
    });
    expect(dashboard.bySource).toEqual([
      {
        source: "Bark",
        leads: 3,
        converted: 2,
        conversionRate: 2 / 3,
        closed: 2,
        estimatedClosedCents: 1_750_000,
        medianFirstResponseSeconds: 7_200,
        awaitingAction: 1,
        purchased: 1,
        hasPurchased: true,
      },
      {
        source: "Thumbtack",
        leads: 2,
        converted: 0,
        conversionRate: 0,
        closed: 0,
        estimatedClosedCents: 0,
        medianFirstResponseSeconds: 7_200,
        awaitingAction: 0,
        purchased: 0,
        hasPurchased: false,
      },
    ]);
    expect(Object.fromEntries(dashboard.byStatus.map((row) => [row.status, row.leads]))).toEqual({
      inquiry: 1,
      pitching: 1,
      closed: 1,
      finished: 1,
      lost: 1,
    });
    expect(dashboard.byChannel.map((row) => [row.channel, row.leads])).toEqual([
      ["collector", 3],
      ["webhook", 2],
    ]);
    expect(
      Object.fromEntries(dashboard.bySalesperson.map((row) => [String(row.salespersonId), row.leads])),
    ).toEqual({ [people.sam]: 2, [people.sue]: 2, null: 1 });
    expect(await manager.dashboard()).toEqual(dashboard);
  });

  it("names salespeople, groups blank sources and gives each status its closed value", async () => {
    // Two more leads with no source: one empty, one only spaces.
    for (const blank of ["", "   "]) {
      const id = await seed({ salesperson: people.sue });
      await db.update(events).set({ source: blank }).where(eq(events.id, id));
    }
    const dashboard = await admin.dashboard();
    // One row for both, which the page shows as "Unknown".
    const blank = dashboard.bySource.filter((row) => row.source.trim() === "");
    expect(blank).toHaveLength(1);
    expect(blank[0]).toMatchObject({ source: "", leads: 2 });
    // Names, not ids; the unassigned lead has no name.
    expect(
      Object.fromEntries(dashboard.bySalesperson.map((row) => [String(row.salespersonId), row.salespersonName])),
    ).toEqual({ [people.sam]: "Sam Seller", [people.sue]: "Sue Seller", null: null });
    // By status keeps today's counts and adds each status's closed value.
    expect(
      Object.fromEntries(dashboard.byStatus.map((row) => [row.status, [row.leads, row.estimatedClosedCents]])),
    ).toEqual({
      inquiry: [3, 0],
      pitching: [1, 0],
      closed: [1, 1_000_000],
      finished: [1, 750_000],
      lost: [1, 0],
    });
  });

  it("shows a salesperson only their own leads", async () => {
    const dashboard = await sam.dashboard();
    expect(dashboard.scope).toBe("own");
    expect(dashboard.totals).toMatchObject({
      leads: 2,
      converted: 1,
      closed: 1,
      estimatedClosedCents: 1_000_000,
      awaitingAction: 1,
    });
    expect(dashboard.bySource.map((row) => row.source)).toEqual(["Bark"]);
    expect(dashboard.bySalesperson.map((row) => row.salespersonId)).toEqual([people.sam]);
  });

  it("covers the range by New York days and refuses a bad range", async () => {
    const september = await admin.dashboard("?from=2026-09-01&to=2026-09-30");
    expect(september.totals.leads).toBe(1);
    const defaults = await admin.dashboard("");
    expect(defaults.to >= defaults.from).toBe(true);
    for (const query of ["?from=2026-10-31&to=2026-10-01", "?from=2026-02-30", "?to=soon"])
      expect((await admin.call(`/api/leads/dashboard${query}`)).status).toBe(400);
    expect((await staff.call("/api/leads/dashboard")).status).toBe(403);
  });
});
