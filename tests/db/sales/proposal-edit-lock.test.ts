import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { leads, proposalEditLocks, users } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { takeProposalEditLock } from "../../../worker/records/sales/proposal-edit-locks";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import { EDIT_LOCK_SECONDS, type ProposalDetail, type ProposalEditLock } from "../../../shared/proposals";

// One editor at a time per proposal. A second person sees who is
// editing and can take over; a lock not renewed in time is free; sent
// proposals can't be edited.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
// A second connection, for two people opening a proposal at the same moment.
const otherClient = postgres(url, { max: 1 });
const otherDb = drizzle(otherClient, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people: Record<"sam" | "mia" | "kit", Actor> = {
  sam: { userId: "f4010000-0000-4000-8000-000000000001", role: "salesperson" },
  mia: { userId: "f4010000-0000-4000-8000-000000000002", role: "sales_manager" as Role },
  kit: { userId: "f4010000-0000-4000-8000-000000000003", role: "kitchen_staff" as Role },
};
const as = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => people[who] });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const sam = as("sam");
const mia = as("mia");
const kit = as("kit");

const tables = sql`truncate table marketing_orders, proposal_edit_locks, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.insert(users).values([
    { id: people.sam.userId, email: "sam@flow401.example", name: "Sam Sample", role: "salesperson", mobile: "2025550401", status: "active" as const },
    { id: people.mia.userId, email: "mia@flow401.example", name: "Mia Sample", role: "sales_manager", mobile: "2025550402", status: "active" as const },
  ]).onConflictDoNothing();
});
beforeEach(async () => {
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(users).where(sql`${users.id} in (${people.sam.userId}, ${people.mia.userId})`);
  await client.end();
  await otherClient.end();
});

const setup = async () => {
  const juniper = await sam<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] }, 201);
  const event = await sam<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: juniper.id }, 201);
  await leadOfEvent(db, event.id);
  return sam<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
};
const lockPath = (id: string) => `/api/proposals/${id}/edit-lock`;

describe("one editor at a time", () => {
  it("shows the second editor who is editing, and lets them take over", async () => {
    const proposal = await setup();
    const first = await sam<ProposalEditLock>("POST", lockPath(proposal.id), {});
    expect(first).toMatchObject({ mine: true, holder: { id: people.sam.userId, name: "Sam Sample" } });
    // Renewing keeps when Sam started.
    expect((await sam<ProposalEditLock>("POST", lockPath(proposal.id), {})).since).toBe(first.since);

    const second = await mia<ProposalEditLock>("POST", lockPath(proposal.id), {});
    expect(second).toEqual({ mine: false, holder: { id: people.sam.userId, name: "Sam Sample" }, since: first.since });
    // Mia's release doesn't free Sam's lock.
    await mia("DELETE", lockPath(proposal.id));
    expect((await mia<ProposalEditLock>("POST", lockPath(proposal.id), {})).mine).toBe(false);

    expect(await mia<ProposalEditLock>("POST", lockPath(proposal.id), { takeOver: true })).toMatchObject({ mine: true, holder: { name: "Mia Sample" } });
    // Sam's next renewal learns he lost it.
    expect(await sam<ProposalEditLock>("POST", lockPath(proposal.id), {})).toMatchObject({ mine: false, holder: { name: "Mia Sample" } });

    await mia("DELETE", lockPath(proposal.id));
    expect(await db.select().from(proposalEditLocks)).toEqual([]);
    expect((await sam<ProposalEditLock>("POST", lockPath(proposal.id), {})).mine).toBe(true);
  });

  it("gives the lock to one of two people who open it at the same moment", async () => {
    const proposal = await setup();
    for (let round = 0; round < 5; round += 1) {
      const locks = await Promise.all([
        takeProposalEditLock(db, people.sam, proposal.id, { takeOver: false }),
        takeProposalEditLock(otherDb, people.mia, proposal.id, { takeOver: false }),
      ]);
      const [row] = await db.select().from(proposalEditLocks);
      expect(locks.map((lock) => lock.mine).sort()).toEqual([false, true]);
      expect(locks.map((lock) => lock.holder?.id)).toEqual([row.userId, row.userId]);
      await db.delete(proposalEditLocks);
    }
  });

  it.each([[false, "Mia Sample"], [true, "Sam Sample"]])(
    "waits for a first lock being taken, then follows it (take over: %s)",
    async (takeOver, holder) => {
      const proposal = await setup();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let ready!: () => void;
      const taken = new Promise<void>((resolve) => (ready = resolve));
      // Mia's lock is written but not committed yet.
      const mias = otherDb.transaction(async (tx) => {
        await tx.insert(proposalEditLocks).values({ proposalId: proposal.id, userId: people.mia.userId, startedAt: new Date(), heartbeatAt: new Date() });
        ready();
        await gate;
      });
      await Promise.race([taken, mias]);
      let settled = false;
      const sams = takeProposalEditLock(db, people.sam, proposal.id, { takeOver }).finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      release();
      await mias;
      expect(await sams).toMatchObject({ mine: takeOver, holder: { name: holder } });
      expect(await db.select().from(proposalEditLocks)).toHaveLength(1);
    },
  );

  it("frees a lock nobody renewed (a closed tab)", async () => {
    const proposal = await setup();
    await sam("POST", lockPath(proposal.id), {});
    const later = new Date(Date.now() + (EDIT_LOCK_SECONDS + 1) * 1000);
    expect((await takeProposalEditLock(db, people.mia, proposal.id, { takeOver: false }, later)).mine).toBe(true);
  });

  it("refuses editing without proposal rights, and a Lost lead's proposal (409)", async () => {
    const proposal = await setup();
    expect(await kit("POST", lockPath(proposal.id), {}, 403)).toMatchObject({ error: { code: "FORBIDDEN" } });
    await db.update(leads).set({ status: "lost" }).where(eq(leads.id, proposal.leadId));
    await sam("POST", lockPath(proposal.id), {}, 409);
  });
});
