import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { PinnedRecord, PinRow } from "../../../shared/action-bar-pin";

// Each person's action bar pin: pinning a lead, event or proposal, the
// menu's rows as each person may see them, kept to its owner, and no
// pin once the record is archived. Invented people and records.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  ada: { id: "ab1a0000-0000-4000-8000-000000000001", role: "admin" as Role },
  sue: { id: "ab1a0000-0000-4000-8000-000000000002", role: "salesperson" as Role },
  sam: { id: "ab1a0000-0000-4000-8000-000000000003", role: "staff" as Role },
};
const signedInAs = (person: { id: string; role: Role }) => {
  const actor: Actor = { userId: person.id, role: person.role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, body?: unknown) =>
    app.request("/api/home/action-bar-pin", {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  return {
    get: async () => {
      const response = await call("GET");
      expect(response.status).toBe(200);
      return (await response.json()) as PinnedRecord | null;
    },
    pin: (kind: string, id: string) => call("PUT", { kind, id }),
    unpin: () => call("DELETE"),
  };
};
const ada = signedInAs(people.ada);
const sue = signedInAs(people.sue);
const sam = signedInAs(people.sam);

const ids = {
  negotiationLead: "ab1b0000-0000-4000-8000-000000000001",
  closedLead: "ab1b0000-0000-4000-8000-000000000002",
  gala: "ab1c0000-0000-4000-8000-000000000001",
  prepDay: "ab1c0000-0000-4000-8000-000000000002",
  proposal: "ab1d0000-0000-4000-8000-000000000001",
  beo: "ab1e0000-0000-4000-8000-000000000001",
};
const synthetic = { key: "synthetic.docx", fileName: "synthetic.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 };
const row = (pin: PinnedRecord | null, key: PinRow["key"]) => pin?.rows.find((each) => each.key === key);
const keys = (pin: PinnedRecord | null) => pin?.rows.map((each) => each.key);

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(sql`truncate table action_bar_pins, tasks, proposal_versions, proposals, kitchen_menus, pull_list_groups, pull_lists, beos, events, leads, audit_log, users cascade`);
  await db.insert(schema.users).values(Object.entries(people).map(([name, person], index) => ({
    id: person.id, role: person.role, email: `${name}@pin.example.test`, name, mobile: `202555150${index}`, status: "active" as const,
  })));
  // A lead at Negotiation with no event yet, Sue's.
  await db.insert(schema.leads).values({ id: ids.negotiationLead, name: "Nora Example", eventName: "Example garden party", status: "negotiation", assignedSalespersonId: people.sue.id });
  // A closed lead and its event, with a BEO, pull list, kitchen menu, a sent
  // proposal at version 2 and tasks. Sam runs the event.
  await db.insert(schema.leads).values({ id: ids.closedLead, name: "Gale Example", eventName: "Example harbor gala", status: "closed", assignedSalespersonId: people.sue.id });
  await db.insert(schema.events).values({ id: ids.gala, leadId: ids.closedLead, title: "Example harbor gala", startsAt: new Date("2026-12-31T23:00:00Z"), status: "preparation", assignedSalespersonId: people.sue.id, productionLeadId: people.sam.id });
  await db.update(schema.leads).set({ eventId: ids.gala }).where(eq(schema.leads.id, ids.closedLead));
  await db.insert(schema.beos).values({ id: ids.beo, eventId: ids.gala });
  await db.insert(schema.pullLists).values({ eventId: ids.gala });
  await db.insert(schema.kitchenMenus).values({ eventId: ids.gala });
  await db.insert(schema.proposals).values({ id: ids.proposal, leadId: ids.closedLead, title: "Example quote", active: true, sentAt: new Date("2026-12-01T15:00:00Z") });
  for (const number of [1, 2]) {
    const [version] = await db.insert(schema.proposalVersions).values({ proposalId: ids.proposal, number, status: "ready", completedAt: new Date(), docx: synthetic }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, ids.proposal));
  }
  await db.insert(schema.tasks).values([
    { title: "Confirm linens", eventId: ids.gala, status: "todo" },
    { title: "Order ice", eventId: ids.gala, status: "in_progress" },
    { title: "Send menu", eventId: ids.gala, status: "done" },
  ]);
  // An internal prep day with no lead.
  await db.insert(schema.events).values({ id: ids.prepDay, title: "Example prep day", startsAt: new Date("2026-12-30T14:00:00Z"), status: "preparation", internal: true, eventType: "Internal" });
});
afterAll(async () => { await client.end(); });

it("creates action_bar_pins with one row per person and RLS on", async () => {
  const [table] = await db.execute<{ relrowsecurity: boolean }>(sql`select relrowsecurity from pg_class where relname = 'action_bar_pins'`);
  expect(table.relrowsecurity).toBe(true);
  await db.insert(schema.actionBarPins).values({ userId: people.sue.id, leadId: ids.negotiationLead });
  await expect(db.insert(schema.actionBarPins).values({ userId: people.sue.id, eventId: ids.gala })).rejects.toThrow();
  // Exactly one of a lead and an event.
  await expect(db.insert(schema.actionBarPins).values({ userId: people.ada.id })).rejects.toThrow();
});

it("a person with nothing pinned gets null", async () => {
  expect(await sue.get()).toBeNull();
});

it("a lead at Negotiation with no event greys the event's rows with No event yet", async () => {
  const response = await sue.pin("lead", ids.negotiationLead);
  expect(response.status).toBe(200);
  const pin = await sue.get();
  expect(pin).toMatchObject({ name: "Example garden party", leadId: ids.negotiationLead, eventId: null, eventTitle: null });
  expect(keys(pin)).toEqual(["lead", "proposal", "event", "beo", "tasks", "pull_lists", "kitchen_menu"]);
  expect(row(pin, "lead")).toMatchObject({ to: `/leads/${ids.negotiationLead}`, status: "negotiation", missing: null });
  expect(row(pin, "proposal")).toMatchObject({ to: null, missing: "no_proposal" });
  for (const key of ["event", "beo", "pull_lists", "kitchen_menu", "tasks"] as const)
    expect(row(pin, key)).toMatchObject({ to: null, missing: "no_event" });
});

it("pinning the lead or its event gives the same rows, with each page's address and state", async () => {
  await sue.pin("lead", ids.closedLead);
  const byLead = await sue.get();
  await sue.pin("event", ids.gala);
  const byEvent = await sue.get();
  expect(byEvent?.rows).toEqual(byLead?.rows);
  // The lead opens its event, so it has no row of its own.
  expect(keys(byEvent)).toEqual(["proposal", "event", "beo", "tasks", "pull_lists", "kitchen_menu"]);
  expect(byEvent).toMatchObject({ name: "Example harbor gala", leadId: ids.closedLead, eventId: ids.gala, eventTitle: "Example harbor gala", proposalIds: [ids.proposal] });
  expect(row(byEvent, "proposal")).toMatchObject({ to: `/proposals/${ids.proposal}`, version: 2, sent: true });
  expect(row(byEvent, "event")).toMatchObject({ to: `/events/${ids.gala}`, status: "preparation" });
  expect(row(byEvent, "beo")).toMatchObject({ to: `/events/${ids.gala}/beo/${ids.beo}`, status: null });
  expect(row(byEvent, "tasks")).toMatchObject({ to: `/events/${ids.gala}/operations?tab=tasks`, open: 2 });
  expect(row(byEvent, "pull_lists")).toMatchObject({ to: `/events/${ids.gala}?tab=pull-list` });
  expect(row(byEvent, "kitchen_menu")).toMatchObject({ to: `/kitchen/events/${ids.gala}` });
  // A person has one pin: the second replaced the first.
  expect(await db.select().from(schema.actionBarPins)).toHaveLength(1);
});

it("a lead has no row while it has an event the person can open, a Canceled one too", async () => {
  await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, ids.gala));
  await sue.pin("lead", ids.closedLead);
  const pin = await sue.get();
  expect(row(pin, "lead")).toBeUndefined();
  expect(row(pin, "event")).toMatchObject({ to: `/events/${ids.gala}`, status: "canceled" });
});

it("a lead whose event the person can't open keeps its row, and shows none of the event's", async () => {
  await sue.pin("lead", ids.closedLead);
  await db.update(schema.events).set({ assignedSalespersonId: people.ada.id }).where(eq(schema.events.id, ids.gala));
  const pin = await sue.get();
  expect(row(pin, "lead")).toMatchObject({ to: `/leads/${ids.closedLead}`, status: "closed" });
  expect(row(pin, "event")).toBeUndefined();
});

it("a proposal pins its lead", async () => {
  const pinned = await sue.pin("proposal", ids.proposal);
  expect(pinned.status).toBe(200);
  expect(await pinned.json()).toMatchObject({ leadId: ids.closedLead, eventId: ids.gala });
  const [saved] = await db.select().from(schema.actionBarPins);
  expect(saved).toMatchObject({ leadId: ids.closedLead, eventId: null });
});

it("an event made without a lead has no Lead or Proposal row", async () => {
  await ada.pin("event", ids.prepDay);
  const pin = await ada.get();
  expect(pin).toMatchObject({ name: "Example prep day", internal: true, leadId: null });
  expect(keys(pin)).toEqual(["event", "beo", "tasks", "pull_lists", "kitchen_menu"]);
  expect(row(pin, "beo")).toMatchObject({ missing: "no_beo" });
  // Whoever edits pull lists can open them before the first line is on one.
  expect(row(pin, "pull_lists")).toMatchObject({ to: `/events/${ids.prepDay}?tab=pull-list`, missing: null });
  expect(row(pin, "kitchen_menu")).toMatchObject({ missing: "no_kitchen_menu" });
});

it("a person who can't edit pull lists has the row while a list is theirs to pull", async () => {
  await sam.pin("event", ids.gala);
  expect(row(await sam.get(), "pull_lists")).toBeUndefined();
  const [list] = await db.select().from(schema.pullLists).where(eq(schema.pullLists.eventId, ids.gala));
  await db.insert(schema.pullListPullers).values({ pullListId: list.id, list: "bar", userId: people.sue.id });
  expect(row(await sam.get(), "pull_lists")).toBeUndefined();
  await db.insert(schema.pullListPullers).values({ pullListId: list.id, list: "bar", userId: people.sam.id });
  expect(row(await sam.get(), "pull_lists")).toMatchObject({ to: `/events/${ids.gala}?tab=pull-list`, missing: null });
  // The event has no pull list at all: greyed, and why.
  await db.delete(schema.pullLists);
  expect(row(await sam.get(), "pull_lists")).toMatchObject({ to: null, missing: "no_pull_list" });
});

it("each person sees only their own pin", async () => {
  await ada.pin("event", ids.gala);
  expect(await sue.get()).toBeNull();
  await sue.pin("lead", ids.negotiationLead);
  expect((await ada.get())?.eventId).toBe(ids.gala);
  expect((await sue.get())?.leadId).toBe(ids.negotiationLead);
  // Unpinning is one's own too.
  expect((await sue.unpin()).status).toBe(204);
  expect(await sue.get()).toBeNull();
  expect((await ada.get())?.eventId).toBe(ids.gala);
});

it("a person without permission to see proposals or leads gets no Lead or Proposal row", async () => {
  // Staff run the event but can't open leads or proposals.
  const pinned = await sam.pin("event", ids.gala);
  expect(pinned.status).toBe(200);
  const pin = await sam.get();
  expect(keys(pin)).toEqual(["event", "beo", "tasks", "kitchen_menu"]);
  expect(pin?.proposalIds).toEqual([]);
});

it("refuses to pin a record the person can't open, as opening it would", async () => {
  expect((await sam.pin("lead", ids.negotiationLead)).status).toBe(404);
  expect((await sam.pin("event", ids.prepDay)).status).toBe(404);
  expect((await sue.pin("event", "ab1c0000-0000-4000-8000-0000000000ff")).status).toBe(404);
  expect((await sue.pin("client", ids.gala)).status).toBe(400);
  expect(await db.select().from(schema.actionBarPins)).toHaveLength(0);
});

it("a pin whose event was archived reads as no pin and is left as it is", async () => {
  await ada.pin("event", ids.gala);
  await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, ids.gala));
  expect(await ada.get()).toBeNull();
  expect(await ada.get()).toBeNull();
  expect(await db.select().from(schema.actionBarPins)).toMatchObject([{ eventId: ids.gala }]);
});

it("archiving a pinned lead, or losing access to it, shows no pin", async () => {
  await sue.pin("lead", ids.negotiationLead);
  // Reassigned to someone else: Sue can't open it any more.
  await db.update(schema.leads).set({ assignedSalespersonId: people.ada.id }).where(eq(schema.leads.id, ids.negotiationLead));
  expect(await sue.get()).toBeNull();
  await ada.pin("lead", ids.negotiationLead);
  await db.update(schema.leads).set({ archivedAt: new Date() }).where(eq(schema.leads.id, ids.negotiationLead));
  expect(await ada.get()).toBeNull();
});

it("a pinned lead whose event was archived shows No event yet", async () => {
  await sue.pin("lead", ids.closedLead);
  await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, ids.gala));
  const pin = await sue.get();
  expect(pin?.eventId).toBeNull();
  expect(pin?.eventTitle).toBeNull();
  expect(row(pin, "event")).toMatchObject({ missing: "no_event" });
  expect(row(pin, "lead")).toMatchObject({ to: `/leads/${ids.closedLead}` });
});

it("goes with the person", async () => {
  await sue.pin("lead", ids.negotiationLead);
  await db.delete(schema.users).where(eq(schema.users.id, people.sue.id));
  expect(await db.select().from(schema.actionBarPins)).toHaveLength(0);
});
