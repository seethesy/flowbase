import { afterAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import type { RunWithDb } from "../../../worker/hono";
import { seedUsers } from "../../../worker/db/seed";
import { salesClientSchema, salesDataSchema, salesReportSchema } from "../../../shared/sales";
import { noteFromText } from "../../../shared/notes";
import { countingDb } from "../counting-db";
import { leadOfEvent } from "../lead-of-event";

const client = postgres(process.env.DATABASE_URL!, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const admin = seedUsers.find((row) => row.role === "admin")!;
const salespeople = seedUsers.filter((row) => row.role === "salesperson");
const actor = (id: string, role: Role): Actor => ({ userId: id, role });
const call = (id: string, role: Role, path: string, init?: RequestInit) => createApp({ withDb, resolveActor: async () => actor(id, role) }).request(path, init, { ASSETS: { fetch } });
const ids = {
  client: "a0000000-0000-4000-8000-000000000001",
  events: [1, 2, 3].map((n) => `b0000000-0000-4000-8000-00000000000${n}`),
  proposals: [1, 2, 3].map((n) => `c0000000-0000-4000-8000-00000000000${n}`),
  versions: [1, 2, 3].map((n) => `d0000000-0000-4000-8000-00000000000${n}`),
};

beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, sales_views, proposal_version_mappings, proposal_mappings, proposal_versions, proposals, payments, payment_schedule_items, leads, event_salespeople, events, clients cascade`);
  await db.insert(s.clients).values({ id: ids.client, name: "Aster", kind: "organization", assignedSalespersonId: salespeople[0].id });
  for (let i = 0; i < 3; i++) {
    const owner = i === 2 ? salespeople[1].id : salespeople[0].id;
    await db.insert(s.events).values({ id: ids.events[i], title: `Event ${i + 1}`, clientId: ids.client,
      startsAt: new Date(`2026-${i === 2 ? "12" : "11"}-${String(12 + i).padStart(2, "0")}T23:00:00Z`),
      status: i === 2 ? "preparation" : "finished", assignedSalespersonId: owner });
    await db.insert(s.proposals).values({ id: ids.proposals[i], leadId: await leadOfEvent(db, ids.events[i]), clientId: ids.client,
      title: `Proposal ${i + 1}`, assignedSalespersonId: owner });
    await db.insert(s.proposalVersions).values({ id: ids.versions[i], proposalId: ids.proposals[i], number: 1,
      status: "ready", completedAt: new Date(), docx: { key: `test-${i}`, fileName: `test-${i}.docx`, contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 } });
    await db.update(s.proposals).set({ currentVersionId: ids.versions[i] }).where(eq(s.proposals.id, ids.proposals[i]));
    const totalCents = (i + 1) * 100_000;
    const data = { versionId: ids.versions[i], totalCents, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] };
    await db.insert(s.proposalMappings).values({ proposalId: ids.proposals[i], versionId: ids.versions[i], data });
    await db.insert(s.proposalVersionMappings).values({ versionId: ids.versions[i], data });
    await db.insert(s.paymentScheduleItems).values({ eventId: ids.events[i], kind: "balance", amountCents: totalCents, dueDate: "2026-12-20" });
    await db.insert(s.payments).values({ eventId: ids.events[i], method: "cash", amountCents: 20_000, receivedOn: "2026-11-10" });
    // The source is on the event's lead.
    await db.update(s.leads).set({ name: `Lead ${i}`, channel: "manual", source: i === 1 ? "Bark" : "Referral" })
      .where(eq(s.leads.eventId, ids.events[i]));
  }
});
afterAll(async () => { await db.execute(sql`truncate table sales_views`); await client.end(); });

describe("sales dataset", () => {
  it("shows a proposal at its lead's status and scopes a salesperson's rows", async () => {
    const before = salesDataSchema.parse(await (await call(admin.id, "admin", "/api/sales")).json());
    expect(before.rows.find((row) => row.id === ids.proposals[0])?.stage).toBe("closed");
    await db.update(s.leads).set({ status: "negotiation" }).where(eq(s.leads.eventId, ids.events[0]));
    const after = salesDataSchema.parse(await (await call(admin.id, "admin", "/api/sales")).json());
    expect(after.rows.find((row) => row.id === ids.proposals[0])?.stage).toBe("negotiation");
    const own = salesDataSchema.parse(await (await call(salespeople[0].id, "salesperson", "/api/sales")).json());
    expect(own.rows.some((row) => row.id === ids.events[2] || row.id === ids.proposals[2])).toBe(false);
    expect(own.rows.find((row) => row.id === ids.proposals[0])?.totalCents).toBe(100_000);
    expect((await call(seedUsers.find((row) => row.role === "kitchen_staff")!.id, "kitchen_staff", "/api/sales")).status).toBe(403);
  });
  it("shows all statuses, balances and the booked lifetime total for a client", async () => {
    const result = salesClientSchema.parse(await (await call(admin.id, "admin", `/api/sales/clients/${ids.client}`)).json());
    expect(result.events.map((event) => event.status).sort()).toEqual(["finished", "finished", "preparation"]);
    expect(result.events.map((event) => event.balanceCents).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([80_000, 180_000, 280_000]);
    expect(result.lifetimeBookedCents).toBe(600_000);
    expect(result.events.every((event) => event.proposals[0].versions[0].number === 1)).toBe(true);
  });
  it("reads one client's page from that client's records alone, for each role", async () => {
    const other = "a0000000-0000-4000-8000-000000000002";
    const everyone = salesDataSchema.parse(await (await call(admin.id, "admin", "/api/sales")).json()).rows;
    // Another client, with the third event and its proposal, and a lead of its own.
    await db.insert(s.clients).values({ id: other, name: "Birch", kind: "organization", assignedSalespersonId: salespeople[1].id });
    await db.update(s.events).set({ clientId: other }).where(eq(s.events.id, ids.events[2]));
    await db.insert(s.leads).values({ name: "Birch again", clientId: other, assignedSalespersonId: salespeople[1].id });
    const counted = countingDb(client);
    const read = async (id: string, role: Role, clientId: string) => {
      const app = createApp({ withDb: (_env, run) => run(counted.db), resolveActor: async () => actor(id, role) });
      let response!: Response;
      const statements = await counted.during(async () => { response = await app.request(`/api/sales/clients/${clientId}`, undefined, { ASSETS: { fetch } }); });
      return { status: response.status, statements, sales: response.status === 200 ? salesClientSchema.parse(await response.json()) : null };
    };
    const totals = (sales: Awaited<ReturnType<typeof read>>["sales"]) => sales && {
      lifetime: sales.lifetimeBookedCents,
      events: sales.events.map((event) => [event.eventId, event.totalCents, event.proposals.map((proposal) => [proposal.id, proposal.versions.map((version) => version.totalCents)])]),
    };
    const event = (index: number) => [ids.events[index], everyone.find((row) => row.id === ids.events[index])!.totalCents, [[ids.proposals[index], [(index + 1) * 100_000]]]];
    const aster = { lifetime: 300_000, events: [event(1), event(0)] }, birch = { lifetime: 300_000, events: [event(2)] };
    for (const [id, role] of [[admin.id, "admin"], [seedUsers.find((row) => row.role === "sales_manager")?.id ?? admin.id, "sales_manager"]] as const) {
      expect(totals((await read(id, role, ids.client)).sales)).toEqual(aster);
      expect(totals((await read(id, role, other)).sales)).toEqual(birch);
    }
    // A salesperson opens their own client only.
    expect(totals((await read(salespeople[0].id, "salesperson", ids.client)).sales)).toEqual(aster);
    expect((await read(salespeople[0].id, "salesperson", other)).status).toBe(404);
    expect(totals((await read(salespeople[1].id, "salesperson", other)).sales)).toEqual(birch);
    expect((await read(seedUsers.find((row) => row.role === "kitchen_staff")!.id, "kitchen_staff", ids.client)).status).toBe(403);
    // Leads, events and clients are read by the client's id.
    const { statements } = await read(admin.id, "admin", ids.client);
    for (const [table, condition] of [["clients", '"clients"."id" = $'], ["leads", '"leads"."client_id" = $'], ["events", '"events"."client_id" = $']])
      expect(statements.filter((statement) => statement.includes(` from "${table}" where `)).every((statement) => statement.includes(condition) || statement.includes(" in ($")), table).toBe(true);
  });
  it("reads only a version's number and total, and no lead's message, notes or raw record", async () => {
    const pricing = (totalCents: number) => ({ lines: [], percentRows: [], subtotalCents: totalCents, totalCents });
    const docx = { key: "long", fileName: "long.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 };
    // Made in the structured editor: the total is on the version, and the file's says something else.
    const written = { document: { sections: ["A long document"] }, draft: { sections: ["A long draft"] } } as unknown as Partial<typeof s.proposalVersions.$inferInsert>;
    await db.update(s.proposalVersions).set({ ...written, pricing: pricing(123_457), pdf: docx }).where(eq(s.proposalVersions.id, ids.versions[0]));
    // An earlier version, with no total but the one read from its file.
    const [earlier] = await db.insert(s.proposalVersions).values({ proposalId: ids.proposals[0], number: 2, status: "ready", completedAt: new Date(), docx, ...written }).returning();
    await db.insert(s.proposalVersionMappings).values({ versionId: earlier.id, data: { versionId: earlier.id, totalCents: 98_765, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] } });
    await db.update(s.leads).set({ message: "A long message", notes: noteFromText("Long notes"), rawPayload: { raw: "record" } });

    const card = `/api/proposals?${new URLSearchParams({ fields: "title,leadStatus", take: "10", orderBy: "title:asc" })}`;
    const paths = ["/api/sales", "/api/sales/reports", `/api/sales/clients/${ids.client}`, `/api/sales/clients/${ids.client}/proposals`, card];
    const counted = countingDb(client);
    for (const [id, role, count] of [[admin.id, "admin", 3], [salespeople[0].id, "salesperson", 2]] as const) {
      const app = createApp({ withDb: (_env, run) => run(counted.db), resolveActor: async () => actor(id, role) });
      const answers = new Map<string, unknown>();
      for (const path of paths) {
        const statements = await counted.during(async () => {
          const response = await app.request(path, undefined, { ASSETS: { fetch } });
          expect(response.status, path).toBe(200);
          answers.set(path, await response.json());
        });
        expect(statements.some((statement) => statement.includes('from "proposal_versions"')), path).toBe(true);
        for (const statement of statements) {
          expect(statement, path).not.toMatch(/"(document|draft|docx|pdf|message|notes|raw_payload)"/);
          expect(statement.replace(/"(pricing|data)" ->> 'totalCents'/g, ""), path).not.toMatch(/"(pricing|data)"/);
        }
      }
      const rows = salesDataSchema.parse(answers.get("/api/sales")).rows;
      const totals = (kind: string) => rows.filter((row) => row.kind === kind).map((row) => row.totalCents).sort();
      const expected = [123_457, 200_000, 300_000].slice(0, count);
      for (const kind of ["lead", "proposal", "event"]) expect(totals(kind), kind).toEqual(expected);
      const report = salesReportSchema.parse(answers.get("/api/sales/reports"));
      expect(report.pipeline).toEqual([{ status: "closed", count, totalCents: expected.reduce((sum, cents) => sum + cents, 0) }]);
      expect(report.bookedByMonth[0]).toEqual({ month: "2026-11", count: 2, totalCents: 323_457 });
      const page = salesClientSchema.parse(answers.get(`/api/sales/clients/${ids.client}`));
      expect(page.events.find((event) => event.eventId === ids.events[0])).toMatchObject({ totalCents: 123_457, receivedCents: 20_000, balanceCents: 80_000,
        proposals: [{ id: ids.proposals[0], versions: [{ number: 2, totalCents: 98_765 }, { number: 1, totalCents: 123_457 }] }] });
      expect(answers.get(`/api/sales/clients/${ids.client}/proposals`)).toHaveLength(count);
      expect(answers.get(card)).toMatchObject(["Proposal 1", "Proposal 2", "Proposal 3"].slice(0, count).map((title) => ({ title, leadStatus: "closed" })));
    }
  });
  it("aggregates lead status, booked month and win rate within the owner's scope", async () => {
    const all = salesReportSchema.parse(await (await call(admin.id, "admin", "/api/sales/reports?from=2026-11-01&to=2026-12-31")).json());
    expect(all.pipeline.reduce((sum, row) => sum + row.count, 0)).toBe(3);
    expect(all.bookedByMonth.map((row) => [row.month, row.totalCents])).toEqual([["2026-11", 300_000], ["2026-12", 300_000]]);
    expect(all.winBySource.find((row) => row.source === "Referral")?.rate).toBe(1);
    const own = salesReportSchema.parse(await (await call(salespeople[0].id, "salesperson", "/api/sales/reports")).json());
    expect(own.pipeline.reduce((sum, row) => sum + row.count, 0)).toBe(2);
    expect(own.bookedByMonth).toEqual([{ month: "2026-11", count: 2, totalCents: 300_000 }]);
    await db.update(s.leads).set({ status: "lost" }).where(eq(s.leads.eventId, ids.events[1]));
    const decided = salesReportSchema.parse(await (await call(admin.id, "admin", "/api/sales/reports?from=2026-11-01&to=2026-12-31")).json());
    expect(decided.winBySource.find((row) => row.source === "Referral")?.rate).toBe(1);
    expect(decided.winBySource.find((row) => row.source === "Bark")?.rate).toBe(0);
    expect(decided.pipeline.map((row) => [row.status, row.count])).toEqual([["closed", 2], ["lost", 1]]);
  });
  it("stores saved views per user", async () => {
    const response = await call(salespeople[0].id, "salesperson", "/api/sales/views", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Mine", filter: { kind: "proposal" } }) });
    expect(response.status).toBe(201);
    const mine = await (await call(salespeople[0].id, "salesperson", "/api/sales/views")).json();
    const theirs = await (await call(salespeople[1].id, "salesperson", "/api/sales/views")).json();
    expect(mine).toHaveLength(1);
    expect(theirs).toHaveLength(0);
  });
});
