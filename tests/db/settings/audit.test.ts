import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { auditLog, events } from "../../../worker/db/schema";
import type { Db } from "../../../worker/db/client";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import { updateClient } from "../../../worker/records/sales/clients";
import { updateEvent } from "../../../worker/records/events/events";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type {
  Client,
  ClientInput,
  EventInput,
  FlowEvent,
  Venue,
  VenueInput,
} from "../../../shared/core-records";

// Audit log and record history.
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
  admin: "b0000000-0000-4000-8000-000000000001",
  sam: "b0000000-0000-4000-8000-000000000002",
  sue: "b0000000-0000-4000-8000-000000000003",
};
const as = (
  userId: string,
  role: Role,
  employmentType: EmploymentType = "full_time",
) => {
  const actor: Actor = { userId, role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  const expectJson = async <T>(response: Response, status: number) => {
    expect(response.status).toBe(status);
    return (await response.json()) as T;
  };
  return {
    actor,
    call,
    get: async <T>(path: string) => expectJson<T>(await call("GET", path), 200),
    post: async <T>(path: string, body: unknown, status = 201) =>
      expectJson<T>(await call("POST", path, body), status),
    // Version-checked saves: the PUT carries the record's current
    // version unless the body names one.
    put: async <T>(path: string, body: unknown) => {
      const { updatedAt } = await expectJson<{ updatedAt: string }>(
        await call("GET", path),
        200,
      );
      return expectJson<T>(
        await call("PUT", path, { updatedAt, ...(body as object) }),
        200,
      );
    },
  };
};
const admin = as(people.admin, "admin");
const sam = as(people.sam, "salesperson");
const sue = as(people.sue, "salesperson");
const partTimeSam = as(people.sam, "salesperson", "part_time");
const partTimeStaff = as(
  "b0000000-0000-4000-8000-000000000004",
  "staff",
  "part_time",
);
const lead = as("b0000000-0000-4000-8000-000000000005", "kitchen_lead");

const newClient = (overrides: Partial<ClientInput> = {}): ClientInput => ({
  name: "Juniper & Co.",
  kind: "organization",
  contacts: [
    {
      name: "Olivia Bennett",
      role: "primary_poc",
      email: "olivia@juniper.example",
      phone: "(202) 555-0101",
    },
  ],
  ...overrides,
});
type EditableClient = ClientInput & {
  contacts: NonNullable<ClientInput["contacts"]>;
};
const asInput = (saved: Client): EditableClient => ({
  name: saved.name,
  kind: saved.kind,
  notes: saved.notes,
  tags: saved.tags,
  contacts: saved.contacts.map((contact) => ({
    id: contact.id,
    name: contact.name,
    role: contact.role,
    email: contact.email ?? "",
    phone: contact.phone ?? "",
    notes: contact.notes,
  })),
});
const rowsFor = (entityId: string) =>
  db
    .select()
    .from(auditLog)
    .where(eq(auditLog.entityId, entityId))
    .orderBy(auditLog.createdAt);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("audit rows", () => {
  it("records the create with the actor", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    const [row] = await rowsFor(created.id);
    expect(row).toMatchObject({
      entityType: "client",
      action: "create",
      createdBy: people.sam,
    });
    expect(row.changes.name).toEqual({ before: null, after: "Juniper & Co." });
  });

  it("writes one row with only the changed fields on update", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    await sam.put(`/api/clients/${created.id}`, {
      ...asInput(created),
      name: "Juniper Events",
    });
    const rows = await rowsFor(created.id);
    expect(rows.map((row) => row.action)).toEqual(["create", "update"]);
    expect(rows[1].changes).toEqual({
      name: { before: "Juniper & Co.", after: "Juniper Events" },
    });
  });

  it("writes no row for an update that changes nothing", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    await sam.put(`/api/clients/${created.id}`, asInput(created));
    expect((await rowsFor(created.id)).map((row) => row.action)).toEqual([
      "create",
    ]);
  });

  it("records contact changes inside the client's row", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    const input = asInput(created);
    input.contacts[0].email = "olivia@new.example";
    await sam.put(`/api/clients/${created.id}`, input);
    const [, update] = await rowsFor(created.id);
    expect(Object.keys(update.changes)).toEqual(["contacts"]);
  });

  it("records archive and restore", async () => {
    const created = await admin.post<Venue>("/api/venues", {
      name: "Glasshouse",
      areas: [],
    } satisfies VenueInput);
    await admin.post(`/api/venues/${created.id}/archive`, {}, 200);
    await admin.post(`/api/venues/${created.id}/restore`, {}, 200);
    const rows = await rowsFor(created.id);
    expect(rows.map((row) => row.action)).toEqual([
      "create",
      "archive",
      "restore",
    ]);
    expect(Object.keys(rows[1].changes)).toEqual(["archivedAt"]);
  });

  it("is written in the change's transaction: a rolled-back update leaves no row", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    await db
      .transaction(async (tx) => {
        await updateClient(tx as unknown as Db, sam.actor, created.id, {
          ...asInput(created),
          name: "Never saved",
          contacts: [],
        } as never);
        tx.rollback();
      })
      .catch(() => undefined);
    expect(await sam.get<Client>(`/api/clients/${created.id}`)).toMatchObject({
      name: "Juniper & Co.",
    });
    const rows = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, created.id), eq(auditLog.action, "update")));
    expect(rows).toEqual([]);
  });
});

describe("history endpoint", () => {
  it("returns the history newest first to anyone who can see the record", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    await sam.put(`/api/clients/${created.id}`, {
      ...asInput(created),
      tags: ["Corporate"],
    });
    const history = await sam.get<HistoryEntry[]>(
      `/api/clients/${created.id}/history`,
    );
    expect(history.map((entry) => entry.action)).toEqual(["update", "create"]);
    expect(history[0]).toMatchObject({
      actorId: people.sam,
      changes: { tags: { after: ["Corporate"] } },
    });
    expect(Date.parse(history[0].at)).not.toBeNaN();
  });

  it("answers 404 for a record the caller can't see", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    expect(
      (await sue.call("GET", `/api/clients/${created.id}/history`)).status,
    ).toBe(404);
  });

  it("keeps client history, contacts included, from part-time staff", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    const emailOnly = asInput(created);
    emailOnly.contacts[0].email = "olivia@new.example";
    await sam.put(`/api/clients/${created.id}`, emailOnly);
    const renamed = { ...emailOnly, contacts: [{ ...emailOnly.contacts[0] }] };
    renamed.contacts[0].name = "Olivia B.";
    await sam.put(`/api/clients/${created.id}`, renamed);

    const full = await sam.get<HistoryEntry[]>(
      `/api/clients/${created.id}/history`,
    );
    expect(full.map((entry) => entry.action)).toEqual([
      "update",
      "update",
      "create",
    ]);
    // Part-time Staff can't open client records or their history;
    // contact redaction in history is covered in tests/worker/visibility.test.ts.
    expect(
      (await partTimeSam.call("GET", `/api/clients/${created.id}/history`)).status,
    ).toBe(403);
  });

  it("hides the possible-duplicate match from salespeople", async () => {
    await sue.post<Client>("/api/clients", newClient());
    const flagged = await sam.post<Client>(
      "/api/clients",
      newClient({ name: "Juniper (Sam)" }),
    );
    const own = await sam.get<HistoryEntry[]>(
      `/api/clients/${flagged.id}/history`,
    );
    expect(own[0].changes).not.toHaveProperty("possibleDuplicateOf");
    const managed = await admin.get<HistoryEntry[]>(
      `/api/clients/${flagged.id}/history`,
    );
    expect(managed[0].changes).toHaveProperty("possibleDuplicateOf");
  });

  it("hides venue contacts from part-time users", async () => {
    const created = await admin.post<Venue>("/api/venues", {
      name: "Glasshouse",
      areas: [{ name: "Lawn" }],
      contacts: [
        { name: "Mara", role: "manager", email: "mara@glass.example", phone: "" },
      ],
    } satisfies VenueInput);
    const history = await partTimeStaff.get<HistoryEntry[]>(
      `/api/venues/${created.id}/history`,
    );
    expect(history).toHaveLength(1);
    expect(history[0].changes).not.toHaveProperty("contacts");
    expect(history[0].changes.areas.after).toEqual([
      expect.objectContaining({ name: "Lawn" }),
    ]);
  });
});

// Events go through the same audit log.
describe("event changes", () => {
  const eventInput = (event: FlowEvent): EventInput => ({
    title: event.title,
    date: event.date,
    startTime: event.startTime,
    endTime: event.endTime,
    clientId: event.client!.id,
    pocContactId: event.pocContactId,
    venueId: event.venue?.id ?? null,
    address: event.address,
    areas: event.areas.map((area) => area.name),
    eventType: event.eventType,
    serviceType: event.serviceType,
    foodServiceStyle: event.foodServiceStyle,
    guestCount: event.guestCount,
    servingsCount: event.servingsCount,
    dressCode: event.dressCode,
    arrivalTime: event.arrivalTime,
    eventNotes: event.eventNotes,
    status: event.status,
  });
  const newEvent = async () => {
    const owner = await sam.post<Client>("/api/clients", newClient());
    const event = await sam.post<FlowEvent>("/api/events", {
      title: "Juniper holiday party",
      date: "2026-12-12",
      startTime: "18:00",
      endTime: "22:00",
      clientId: owner.id,
      areas: ["Ballroom"],
    } satisfies EventInput);
    // The kitchen lead leads the event, so they can open it. Production Leads are
    // named through their own route, which needs real users.
    await db
      .update(events)
      .set({ productionLeadId: lead.actor.userId })
      .where(eq(events.id, event.id));
    return event;
  };

  it("audits the create", async () => {
    const event = await newEvent();
    const [row] = await rowsFor(event.id);
    expect(row).toMatchObject({ entityType: "event", action: "create" });
    expect(row.changes.title).toEqual({
      before: null,
      after: "Juniper holiday party",
    });
  });

  it("writes one row with only the changed fields on update", async () => {
    const event = await newEvent();
    await sam.put(`/api/events/${event.id}`, {
      ...eventInput(event),
      guestCount: 120,
      startTime: "19:00",
    });
    const rows = await rowsFor(event.id);
    expect(rows.map((row) => row.action)).toEqual(["create", "update"]);
    expect(rows[1].changes).toEqual({
      guestCount: { before: null, after: 120 },
      startTime: { before: "18:00", after: "19:00" },
    });
  });

  it("doesn't count re-saved areas as a change", async () => {
    const event = await newEvent();
    await sam.put(`/api/events/${event.id}`, eventInput(event));
    expect((await rowsFor(event.id)).map((row) => row.action)).toEqual([
      "create",
    ]);
  });

  it("audits archive and restore", async () => {
    const event = await newEvent();
    await sam.post(`/api/events/${event.id}/archive`, {}, 200);
    await sam.post(`/api/events/${event.id}/restore`, {}, 200);
    expect((await rowsFor(event.id)).map((row) => row.action)).toEqual([
      "create",
      "archive",
      "restore",
    ]);
  });

  it("writes no row when the update rolls back", async () => {
    const event = await newEvent();
    await db
      .transaction(async (tx) => {
        await updateEvent(tx as unknown as Db, sam.actor, event.id, {
          ...eventInput(event),
          title: "Never saved",
        } as never);
        tx.rollback();
      })
      .catch(() => undefined);
    expect(await sam.get<FlowEvent>(`/api/events/${event.id}`)).toMatchObject({
      title: "Juniper holiday party",
    });
    expect((await rowsFor(event.id)).map((row) => row.action)).toEqual([
      "create",
    ]);
  });

  it("serves the history to staff on the event and 404 to others", async () => {
    const event = await newEvent();
    await sam.put(`/api/events/${event.id}`, {
      ...eventInput(event),
      dressCode: "Black tie",
    });
    const history = await lead.get<HistoryEntry[]>(
      `/api/events/${event.id}/history`,
    );
    expect(history[0]).toMatchObject({
      action: "update",
      actorId: people.sam,
      changes: { dressCode: { before: "", after: "Black tie" } },
    });
    expect(
      (await sue.call("GET", `/api/events/${event.id}/history`)).status,
    ).toBe(404);
  });
});
