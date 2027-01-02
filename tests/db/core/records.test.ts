import { roles, employmentTypes } from "../../../shared/access";
import type { EventHub } from "../../../shared/event-hub";
import type { HistoryEntry } from "../../../shared/audit";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clients, jobs } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import { sameRichText } from "../../../shared/rich-text-plain";
import type { PlaceNotes } from "../../../shared/notes";
import type {
  Client,
  ClientInput,
  EventInput,
  EventStatus,
  FlowEvent,
  Venue,
  VenueInput,
} from "../../../shared/core-records";
import { addLocalDays, businessTimeToUtc, businessToday } from "../../../shared/time";
import { everyPage } from "../every-page";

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
  lead: "a0000000-0000-4000-8000-000000000005",
  helper: "a0000000-0000-4000-8000-000000000006",
};
const signedInAs = (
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
  return {
    call,
    get: async <T>(path: string) => {
      const response = await call("GET", path);
      expect(response.status).toBe(200);
      return (await response.json()) as T;
    },
    post: async <T>(path: string, body: unknown, status = 201) => {
      const response = await call("POST", path, body);
      expect(response.status).toBe(status);
      return (await response.json()) as T;
    },
  };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");
const partTimeSam = signedInAs(people.sam, "salesperson", "part_time");
const lead = signedInAs(people.lead, "kitchen_lead");
const helper = signedInAs(people.helper, "staff", "part_time");

const setLeads = (eventId: string, primary: string, assistants: string[]) =>
  db
    .update(schema.events)
    .set({ productionLeadId: primary, assistantLeadIds: assistants })
    .where(eq(schema.events.id, eventId));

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

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, area_notes, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("clients", () => {
  // A Person client's name is always its Primary POC's.
  describe("Person clients are named for their Primary POC", () => {
    const person = (overrides: Partial<ClientInput> = {}) =>
      newClient({ name: "Ignored name", kind: "person", ...overrides });
    const put = async (created: Client, body: Partial<ClientInput>) => {
      const response = await admin.call("PUT", `/api/clients/${created.id}`, {
        ...newClient(), kind: created.kind, name: created.name, contacts: created.contacts.map(({ email, phone, ...contact }) => ({ ...contact, email: email ?? undefined, phone: phone ?? undefined })),
        ...body, updatedAt: created.updatedAt,
      });
      expect(response.status).toBe(200);
      return (await response.json()) as Client;
    };

    it("saves a new Person client with its POC's name", async () => {
      const created = await admin.post<Client>("/api/clients", person());
      expect(created.name).toBe("Olivia Bennett");
    });

    it("renames the client when its POC is renamed", async () => {
      const created = await admin.post<Client>("/api/clients", person());
      const renamed = await put(created, {
        contacts: [{ ...created.contacts[0], name: "Olivia Park", email: undefined, phone: undefined }],
      });
      expect(renamed.name).toBe("Olivia Park");
    });

    it("corrects a different name sent for a Person client", async () => {
      const created = await admin.post<Client>("/api/clients", person());
      const updated = await put(created, { name: "Someone else" });
      expect(updated.name).toBe("Olivia Bennett");
    });

    it("keeps an Organization's own name, and switching kind follows the POC", async () => {
      const org = await admin.post<Client>("/api/clients", newClient());
      expect(org.name).toBe("Juniper & Co.");
      const toPerson = await put(org, { kind: "person" });
      expect(toPerson.name).toBe("Olivia Bennett");
      const toOrg = await put(toPerson, { kind: "organization" });
      expect(toOrg.name).toBe("Olivia Bennett");
      const renamedOrg = await put(toOrg, { name: "Bennett Events" });
      expect(renamedOrg.name).toBe("Bennett Events");
    });

    it("keeps the given name for a Person client with no Primary POC", async () => {
      const created = await admin.post<Client>("/api/clients", person({
        name: "Pat Doe", contacts: [{ name: "Billing desk", role: "billing" }],
      }));
      expect(created.name).toBe("Pat Doe");
    });

    it("the migration renames mismatched Person clients and audits it", async () => {
      const [mismatched] = await db.insert(clients).values({ name: "Old name", kind: "person" }).returning();
      const [org] = await db.insert(clients).values({ name: "Org name", kind: "organization" }).returning();
      await db.insert(schema.clientContacts).values([
        { clientId: mismatched.id, name: "Rae Lin", role: "primary_poc", sortOrder: 0 },
        { clientId: org.id, name: "Someone", role: "primary_poc", sortOrder: 0 },
      ]);
      await client.unsafe(readFileSync("drizzle/0089_flow_352_person_client_names.sql", "utf8"));
      const rows = await db.select().from(clients);
      expect(rows.find((row) => row.id === mismatched.id)?.name).toBe("Rae Lin");
      expect(rows.find((row) => row.id === org.id)?.name).toBe("Org name");
      const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, mismatched.id));
      expect(audit).toEqual([expect.objectContaining({
        entityType: "client", action: "update", createdBy: null,
        changes: { name: { before: "Old name", after: "Rae Lin" } },
      })]);
      expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, org.id))).toEqual([]);
    });
  });

  it("keeps unchanged contact rows on a repeated save and inserts five contacts together", async () => {
    const created = await admin.post<Client>("/api/clients", newClient());
    const contact = created.contacts[0];
    const [before] = await client`select xmin::text as version from client_contacts where id = ${contact.id}`;
    const response = await admin.call("PUT", `/api/clients/${created.id}`, {
      ...newClient(), contacts: [contact], updatedAt: created.updatedAt,
    });
    expect(response.status).toBe(200);
    const [after] = await client`select xmin::text as version from client_contacts where id = ${contact.id}`;
    expect(after.version).toBe(before.version);

    const five = await admin.post<Client>("/api/clients", newClient({
      name: "Five contacts", contacts: Array.from({ length: 5 }, (_, index) => ({
        name: `Contact ${index}`, role: "billing" as const,
      })),
    }));
    expect(five.contacts).toHaveLength(5);
  });
  it("assigns a salesperson's new client to them and lists only their own", async () => {
    const own = await sam.post<Client>("/api/clients", newClient());
    expect(own.assignedSalespersonId).toBe(people.sam);
    await sue.post<Client>(
      "/api/clients",
      newClient({ name: "Glasshouse", contacts: [] }),
    );
    const samList = await sam.get<Client[]>("/api/clients");
    expect(samList.map((c) => c.name)).toEqual(["Juniper & Co."]);
    const all = await manager.get<Client[]>("/api/clients");
    expect(all.map((c) => c.name)).toEqual(["Glasshouse", "Juniper & Co."]);
    expect((await sue.call("GET", `/api/clients/${own.id}`)).status).toBe(404);
  });

  it("warns Admin about a duplicate email and shows the match", async () => {
    const first = await sam.post<Client>("/api/clients", newClient());
    const response = await admin.call(
      "POST",
      "/api/clients",
      newClient({
        name: "Juniper again",
        contacts: [
          { name: "O.", role: "billing", email: "OLIVIA@juniper.example" },
        ],
      }),
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("POSSIBLE_DUPLICATE");
    expect(body.duplicates).toEqual([{ id: first.id, name: "Juniper & Co." }]);
    const confirmed = await admin.post<Client>("/api/clients", {
      ...newClient({ name: "Juniper again" }),
      allowDuplicate: true,
    });
    expect(confirmed.name).toBe("Juniper again");
  });

  it("matches phone numbers by their digits", async () => {
    await admin.post<Client>("/api/clients", newClient());
    const response = await manager.call(
      "POST",
      "/api/clients",
      newClient({
        name: "Other",
        contacts: [{ name: "P", role: "billing", phone: "+1 202.555.0101" }],
      }),
    );
    expect(response.status).toBe(409);
  });

  it("tells a salesperson nothing about another salesperson's match and flags it to Admin", async () => {
    const original = await sue.post<Client>("/api/clients", newClient());
    const response = await sam.call(
      "POST",
      "/api/clients",
      newClient({ name: "Juniper (Sam)" }),
    );
    expect(response.status).toBe(201);
    const created = (await response.json()) as Client;
    expect(JSON.stringify(created)).not.toContain(original.id);
    expect(JSON.stringify(created)).not.toContain("Juniper & Co.");
    expect(created.possibleDuplicateOf).toBeNull();

    const flagged = await admin.get<Client[]>("/api/clients?flagged=true");
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({
      id: created.id,
      possibleDuplicateOf: { id: original.id, name: "Juniper & Co." },
    });
    const events = await db.select().from(jobs);
    expect(events.map((job) => job.type)).toContain(
      "event:client.duplicate_flagged",
    );
  });

  it("warns a salesperson about a duplicate of their own client", async () => {
    await sam.post<Client>("/api/clients", newClient());
    const response = await sam.call(
      "POST",
      "/api/clients",
      newClient({ name: "Again" }),
    );
    expect(response.status).toBe(409);
  });

  it("hides archived clients by default and restores them", async () => {
    const created = await admin.post<Client>("/api/clients", newClient());
    await admin.post(`/api/clients/${created.id}/archive`, {}, 200);
    expect(await admin.get<Client[]>("/api/clients")).toEqual([]);
    const archived = await admin.get<Client[]>("/api/clients?archived=true");
    expect(archived.map((c) => c.id)).toEqual([created.id]);
    const restored = await admin.post<Client>(
      `/api/clients/${created.id}/restore`,
      {},
      200,
    );
    expect(restored.archivedAt).toBeNull();
    expect(await admin.get<Client[]>("/api/clients")).toHaveLength(1);
  });

  it("keeps client records, contacts included, from part-time staff", async () => {
    const created = await sam.post<Client>("/api/clients", newClient());
    // Part-time Staff can't open or change clients.
    const seen = await partTimeSam.call("GET", `/api/clients/${created.id}`);
    expect(seen.status).toBe(403);
    expect(await seen.text()).not.toContain("olivia@");
    expect(
      (
        await partTimeSam.call("PUT", `/api/clients/${created.id}`, {
          name: "Juniper & Co. Events",
          kind: "organization",
          contacts: [],
          updatedAt: created.updatedAt,
        })
      ).status,
    ).toBe(403);
    const full = await sam.get<Client>(`/api/clients/${created.id}`);
    expect(full.contacts[0]).toMatchObject({
      name: "Olivia Bennett",
      email: "olivia@juniper.example",
      phone: "(202) 555-0101",
    });
  });

  it("keeps clients from roles without client access", async () => {
    expect((await lead.call("GET", "/api/clients")).status).toBe(403);
    expect((await lead.call("POST", "/api/clients", newClient())).status).toBe(
      403,
    );
  });

  it("archives contacts removed from the list", async () => {
    const created = await admin.post<Client>(
      "/api/clients",
      newClient({
        contacts: [
          { name: "A", role: "primary_poc" },
          { name: "B", role: "billing" },
        ],
      }),
    );
    const response = await admin.call("PUT", `/api/clients/${created.id}`, {
      name: created.name,
      kind: created.kind,
      contacts: [{ id: created.contacts[1].id, name: "B", role: "billing" }],
      updatedAt: created.updatedAt,
    });
    const updated = (await response.json()) as Client;
    expect(updated.contacts.map((c) => c.name)).toEqual(["B"]);
  });
});

const newVenue = (overrides: Partial<VenueInput> = {}): VenueInput => ({
  name: "The Glasshouse",
  address: "100 Garden Way, Arlington, VA",
  jurisdiction: "VA",
  loadInNotes: "Loading dock on the north side",
  areas: [{ name: "Inside Tent" }, { name: "Outside Tent" }],
  contacts: [
    {
      name: "Mara Venue",
      role: "manager",
      email: "mara@glasshouse.example",
      phone: "703-555-0199",
    },
  ],
  ...overrides,
});

describe("venues", () => {
  it("hides venue contacts from part-time users", async () => {
    const venue = await admin.post<Venue>("/api/venues", newVenue());
    expect(venue.contacts).toHaveLength(1);
    const partTime = await helper.get<Venue>(`/api/venues/${venue.id}`);
    expect(partTime.contacts).toBeNull();
    expect(JSON.stringify(partTime)).not.toContain("mara@");
    const edit = await helper.call("PUT", `/api/venues/${venue.id}`, {
      ...newVenue(),
    });
    expect(edit.status).toBe(403);
  });

  it("validates the jurisdiction", async () => {
    const response = await admin.call(
      "POST",
      "/api/venues",
      newVenue({ jurisdiction: "NY" as "VA" }),
    );
    expect(response.status).toBe(400);
  });

  it("keeps stored contacts when an update omits them", async () => {
    const venue = await admin.post<Venue>("/api/venues", newVenue());
    const response = await admin.call("PUT", `/api/venues/${venue.id}`, {
      ...newVenue({ name: "Glasshouse" }),
      contacts: undefined,
      updatedAt: venue.updatedAt,
    });
    expect(((await response.json()) as Venue).contacts).toHaveLength(1);
  });
});

const newEvent = (clientId: string, overrides: Partial<EventInput> = {}) => ({
  title: "Fall gala",
  date: "2026-11-14",
  startTime: "18:00",
  clientId,
  ...overrides,
});

describe("events", () => {
  it("creates an event from just a title, date, time and client", async () => {
    const owner = await sam.post<Client>("/api/clients", newClient());
    const event = await sam.post<FlowEvent>("/api/events", newEvent(owner.id));
    expect(event).toMatchObject({
      title: "Fall gala",
      date: "2026-11-14",
      startTime: "18:00",
      endTime: null,
      client: { id: owner.id, name: "Juniper & Co." },
      status: "preparation",
      assignedSalespersonId: people.sam,
      venue: null,
      areas: [],
    });
    // 6 pm in New York in November is 11 pm UTC (EST).
    expect(event.startsAt).toBe("2026-11-14T23:00:00.000Z");
  });

  // The client is optional; a point of contact still needs one.
  it("creates an event with no client and attaches one later", async () => {
    const event = await sam.post<FlowEvent>("/api/events", { title: "Open house", date: "2026-11-20", startTime: "10:00" });
    expect(event.client).toBeNull();
    expect(event.assignedSalespersonId).toBe(people.sam);
    const owner = await sam.post<Client>("/api/clients", newClient());
    const contact = owner.contacts[0]?.id ?? null;
    expect((await sam.call("PUT", `/api/events/${event.id}`, {
      title: "Open house", date: "2026-11-20", startTime: "10:00", clientId: null, pocContactId: contact, updatedAt: event.updatedAt,
    })).status).toBe(400);
    const response = await sam.call("PUT", `/api/events/${event.id}`, {
      title: "Open house", date: "2026-11-20", startTime: "10:00", clientId: owner.id, updatedAt: event.updatedAt,
    });
    expect(response.status).toBe(200);
    const updated = (await response.json()) as FlowEvent;
    expect(updated.client).toEqual({ id: owner.id, name: "Juniper & Co." });
  });

  it("rejects an event without a title or time", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    for (const body of [
      newEvent(owner.id, { title: "" }),
      { ...newEvent(owner.id), startTime: undefined },
    ])
      expect((await admin.call("POST", "/api/events", body)).status).toBe(400);
  });

  it("carries a picked venue's address and areas over to the event", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const venue = await admin.post<Venue>("/api/venues", newVenue());
    const event = await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { venueId: venue.id, endTime: "23:00" }),
    );
    expect(event.venue).toEqual({ id: venue.id, name: "The Glasshouse" });
    expect(event.address).toBe("100 Garden Way, Arlington, VA");
    expect(event.areas.map((area) => area.name)).toEqual([
      "Inside Tent",
      "Outside Tent",
    ]);
    expect(event.endTime).toBe("23:00");

    // Per-event areas can be added on top of the venue's.
    const response = await admin.call("PUT", `/api/events/${event.id}`, {
      ...newEvent(owner.id, { venueId: venue.id }),
      areas: ["Inside Tent", "Outside Tent", "Bar Patio"],
      updatedAt: event.updatedAt,
    });
    const updated = (await response.json()) as FlowEvent;
    expect(updated.areas.map((area) => area.name)).toEqual([
      "Inside Tent",
      "Outside Tent",
      "Bar Patio",
    ]);
    const history = await admin.get<FlowEvent[]>(
      `/api/events?venueId=${venue.id}`,
    );
    expect(history.map((e) => e.id)).toEqual([event.id]);
  });

  // The event page's Edit mode saves through PUT /api/events/:id,
  // which a user without events.write can't call.
  it("refuses an event edit from a user without events.write, and keeps the event", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const event = await admin.post<FlowEvent>("/api/events", newEvent(owner.id), 201);
    for (const who of [helper, lead])
      expect(
        (await who.call("PUT", `/api/events/${event.id}`, {
          ...newEvent(owner.id),
          address: "Somewhere else",
          updatedAt: event.updatedAt,
        })).status,
      ).toBe(403);
    expect((await admin.get<FlowEvent>(`/api/events/${event.id}`)).address).toBe(event.address);
  });

  // The text sent with a new event is its first Company note. From then on the
  // notes are changed in the notes store: an event's save never touches them,
  // whatever it sends.
  it("makes the event's first note from a new event's notes and leaves notes alone when the event is saved", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const notes = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Load-in" }] },
        { type: "paragraph", content: [{ type: "text", text: "Side door", marks: [{ type: "underline" }] }] },
      ],
    };
    expect((await admin.post<FlowEvent>("/api/events", newEvent(owner.id), 201)).eventNotes).toBeNull();
    const event = await admin.post<FlowEvent>("/api/events", { ...newEvent(owner.id), eventNotes: notes }, 201);
    expect(sameRichText(event.eventNotes, notes)).toBe(true);
    const { company } = await admin.get<PlaceNotes>(`/api/notes/places/event/${event.id}`);
    expect(company.notes).toEqual([expect.objectContaining({ title: "Event notes", space: "company", source: null })]);
    const response = await admin.call("PUT", `/api/events/${event.id}`, {
      ...newEvent(owner.id),
      eventNotes: { type: "doc", content: [{ type: "paragraph" }] },
      guestRestrictions: "Severe nut allergy",
      transportationNotes: "Van",
      updatedAt: event.updatedAt,
    });
    expect(response.status).toBe(200);
    const saved = (await response.json()) as FlowEvent;
    expect(sameRichText(saved.eventNotes, notes)).toBe(true);
    // Guest restrictions are saved on a route of their own: here they are left alone.
    expect(saved.guestRestrictions).toEqual(event.guestRestrictions);
    expect(saved.guestRestrictions).toMatchObject({ allergies: [], dietary: [], detail: "", noneReported: null });
    for (const dropped of ["transportationNotes", "internalNotes"]) expect(saved).not.toHaveProperty(dropped);
    // The notes keep a history of their own, out of the event's.
    const history = await admin.get<unknown>(`/api/events/${event.id}/history`);
    expect(JSON.stringify(history)).not.toContain("eventNotes");
  });

  it("answers 404, not 403, for another salesperson's event", async () => {
    const owner = await sue.post<Client>("/api/clients", newClient());
    const event = await sue.post<FlowEvent>("/api/events", newEvent(owner.id));
    const response = await sam.call("GET", `/api/events/${event.id}`);
    expect(response.status).toBe(404);
    expect(
      (
        await sam.call("PUT", `/api/events/${event.id}`, {
          ...newEvent(owner.id),
          updatedAt: event.updatedAt,
        })
      ).status,
    ).toBe(404);
    expect(await sam.get<FlowEvent[]>("/api/events")).toEqual([]);
  });

  it("shows staff only the events they lead or assist", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const led = await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { title: "Led" }),
    );
    const assisted = await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { title: "Assisted" }),
    );
    // Stored directly: naming leads through the API needs real users.
    await setLeads(led.id, people.lead, []);
    await setLeads(assisted.id, people.admin, [people.helper]);
    await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { title: "Other" }),
    );
    expect(
      (await lead.get<FlowEvent[]>("/api/events")).map((e) => e.id),
    ).toEqual([led.id]);
    expect(
      (await helper.get<FlowEvent[]>("/api/events")).map((e) => e.id),
    ).toEqual([assisted.id]);
    expect(
      (await lead.call("POST", "/api/events", newEvent(owner.id))).status,
    ).toBe(403);
  });

  it("doesn't record booked_at when an event changes status", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const event = await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id),
    );
    expect(event.bookedAt).toBeNull();
    const pending = await admin.post<FlowEvent>(
      `/api/events/${event.id}/status`,
      { status: "pending" },
      200,
    );
    expect(pending.bookedAt).toBeNull();
  });

  it("refuses a point of contact from another client", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const other = await admin.post<Client>("/api/clients", {
      ...newClient({ name: "Other" }),
      allowDuplicate: true,
    });
    const response = await admin.call(
      "POST",
      "/api/events",
      newEvent(owner.id, { pocContactId: other.contacts[0].id }),
    );
    expect(response.status).toBe(400);
  });

  it("searches what the events table shows, case and accent insensitive, within the viewer's events", async () => {
    const cafe = await admin.post<Client>("/api/clients", newClient({ name: "Café Lumière" }));
    const gala = await admin.post<FlowEvent>("/api/events", newEvent(cafe.id, { title: "Zoë's Gala" }));
    const picnic = await admin.post<FlowEvent>("/api/events", newEvent(cafe.id, { title: "Spring picnic", address: "12 Orchard Lane" }));
    const birch = await sam.post<Client>("/api/clients", newClient({ name: "Birch Hall" }));
    await sam.post<FlowEvent>("/api/events", newEvent(birch.id, { title: "Board dinner" }));
    await db.update(schema.events).set({ status: "pending" }).where(eq(schema.events.id, gala.id));
    const rowan = "a0000000-0000-4000-8000-000000000703";
    await db.insert(schema.users).values({ id: rowan, email: "rowan@records-search.example", name: "Rowan Ortiz", role: "salesperson", mobile: "2025550703", status: "active" }).onConflictDoNothing();
    await db.update(schema.events).set({ assignedSalespersonId: rowan }).where(eq(schema.events.id, picnic.id));
    const titles = async (who: typeof admin, search: string) =>
      (await who.get<FlowEvent[]>(`/api/events?search=${encodeURIComponent(search)}`)).map((event) => event.title).sort();
    expect(await titles(admin, "ZOE")).toEqual(["Zoë's Gala"]);
    expect(await titles(admin, "cafe lumiere")).toEqual(["Spring picnic", "Zoë's Gala"]);
    expect(await titles(admin, "orchard")).toEqual(["Spring picnic"]);
    expect(await titles(admin, "rowan")).toEqual(["Spring picnic"]);
    expect(await titles(admin, "pendin")).toEqual(["Zoë's Gala"]);
    expect(await titles(admin, "birch")).toEqual(["Board dinner"]);
    // What is typed is matched as text: % is no wildcard.
    expect(await titles(admin, "%")).toEqual([]);
    expect(await titles(admin, "no such event")).toEqual([]);
    // A salesperson's search never reaches events they couldn't list anyway.
    expect(await titles(sam, "a")).toEqual(["Board dinner"]);
    expect(await titles(sam, "zoe")).toEqual([]);
  });

  describe("for a list to pick an event from", () => {
    const on = (days: number, time = "12:00") => businessTimeToUtc(addLocalDays(businessToday(), days), time);
    const add = (...rows: Partial<typeof schema.events.$inferInsert>[]) =>
      db.insert(schema.events).values(rows.map((row) => ({ title: "Invented event", startsAt: on(1), ...row }))).returning();
    const past = (count: number, title: string) => Array.from({ length: count }, (_, index) => ({ title: `${title} ${index + 1}`, startsAt: on(-index - 1) }));
    const titles = (events: FlowEvent[]) => events.map((event) => event.title);
    const picked = (who: typeof admin, search = "") => who.get<FlowEvent[]>(`/api/events?order=coming&search=${encodeURIComponent(search)}`);

    it("lists the coming events first, the soonest on top, then the undated and the past ones, the latest on top", async () => {
      await add(
        ...past(110, "Past"),
        { title: "In a year", startsAt: on(365) }, { title: "Next week", startsAt: on(7) }, { title: "Tomorrow", startsAt: on(1, "00:00") }, { title: "Today", startsAt: on(0, "00:00") },
        // The day of an event with no date yet is a stand-in.
        { title: "No date yet", startsAt: on(-400), dateTbd: true },
        { title: "Canceled", startsAt: on(2), status: "canceled" },
      );
      const every = ["Today", "Tomorrow", "Next week", "In a year", "No date yet", ...past(110, "Past").map((event) => event.title)];
      const first = await picked(admin);
      expect(titles(first)).toEqual(every.slice(0, 100));
      expect(first[4].dateTbd).toBe(true);
      const { pages, rows } = await everyPage<FlowEvent>((path) => admin.call("GET", path), "/api/events?order=coming&limit=30");
      expect(titles(rows)).toEqual(every);
      expect(pages.map((page) => page.length)).toEqual([30, 30, 30, 25]);
    });

    it("finds an event by the Events table's search, the coming one before more past ones than a page holds", async () => {
      const birch = await admin.post<Client>("/api/clients", newClient({ name: "Birch Hall" }));
      await add(...past(120, "Harvest supper"), { title: "Harvest lunch", startsAt: on(30) }, { title: "Café Opening", startsAt: on(-900), clientId: birch.id });
      const harvest = await picked(admin, "harvest");
      expect(harvest).toHaveLength(100);
      expect(titles(harvest).slice(0, 3)).toEqual(["Harvest lunch", "Harvest supper 1", "Harvest supper 2"]);
      expect(titles(await picked(admin, "cafe"))).toEqual(["Café Opening"]);
      expect(titles(await picked(admin, "birch"))).toEqual(["Café Opening"]);
    });

    it("offers and names only events the person may open, and names chosen ones whatever their status", async () => {
      const [own, lost, gone, other] = await add(
        { title: "Own dinner", assignedSalespersonId: people.sam }, { title: "Own lost lunch", assignedSalespersonId: people.sam, status: "canceled" },
        { title: "Own deleted brunch", assignedSalespersonId: people.sam, archivedAt: new Date() }, { title: "Another dinner" },
      );
      expect(titles(await picked(sam))).toEqual(["Own dinner"]);
      expect(titles(await picked(sam, "dinner"))).toEqual(["Own dinner"]);
      const chosen = `/api/events?${[own, lost, gone, other].map((event) => `id=${event.id}`).join("&")}&limit=4`;
      expect(titles(await sam.get<FlowEvent[]>(chosen)).sort()).toEqual(["Own deleted brunch", "Own dinner", "Own lost lunch"]);
      expect(await admin.get<FlowEvent[]>(chosen)).toHaveLength(4);
    });
  });

  it("filters events by New York date range", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { date: "2026-11-14", startTime: "23:30" }),
    );
    expect(
      await admin.get<FlowEvent[]>("/api/events?from=2026-11-14&to=2026-11-14"),
    ).toHaveLength(1);
    expect(
      await admin.get<FlowEvent[]>("/api/events?from=2026-11-15"),
    ).toHaveLength(0);
  });

  it("splits events before today into Past (booked) and Lost, newest first", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    const make = async (title: string, date: string, status: EventStatus) => {
      const event = await admin.post<FlowEvent>("/api/events", newEvent(owner.id, { title, date }));
      await db.update(schema.events).set({ status }).where(eq(schema.events.id, event.id));
    };
    await make("Older finished", "2020-03-01", "finished");
    await make("Newer booked", "2021-06-01", "preparation");
    await make("Never booked", "2021-01-01", "pending");
    await make("Called off", "2021-02-01", "canceled");
    await make("Upcoming booked", "2099-01-01", "preparation");
    const titles = async (period: string) =>
      (await admin.get<FlowEvent[]>(`/api/events?period=${period}`)).map((e) => e.title);
    expect(await titles("past")).toEqual(["Newer booked", "Older finished"]);
    expect(await titles("lost")).toEqual(["Called off", "Never booked"]);
    // The plain list leaves the Canceled event out.
    expect(await admin.get<FlowEvent[]>("/api/events")).toHaveLength(4);
  });

  it("keeps a Marketing tab's notes as Company notes, counted per tab for Marketing › Notes", async () => {
    // The signed-in Admin as a user row, so a note can name who wrote it.
    await db.insert(schema.users).values({ id: people.admin, email: "admin@records-notes.example", name: "Avery Admin", role: "admin", mobile: "2025550704", status: "active" }).onConflictDoNothing();
    await db.execute(sql`delete from notes_docs where tab is not null`);
    const socials = "/api/notes/places/tab/marketing.socials";
    expect(await admin.get<PlaceNotes>(socials)).toMatchObject({ company: { count: 0, notes: [] }, personal: { count: 0 }, canAdd: true });
    expect(await admin.get("/api/notes/tabs")).toEqual([]);
    await admin.post("/api/notes", { title: "Reorder flyers", space: "company", place: { kind: "tab", key: "marketing.orders" } });
    await admin.post("/api/notes", { title: "Posting plan", space: "company", place: { kind: "tab", key: "marketing.socials" } });
    await admin.post("/api/notes", { title: "My reminders", space: "personal", place: { kind: "tab", key: "marketing.socials" } });
    const listed = await admin.get<PlaceNotes>(socials);
    expect(listed.company.notes.map((note) => [note.title, note.createdBy])).toEqual([["Posting plan", "Avery Admin"]]);
    expect(listed.personal.notes.map((note) => note.title)).toEqual(["My reminders"]);
    // In the tabs' order; a tab with no note is left out.
    expect(await admin.get("/api/notes/tabs")).toEqual([
      { key: "marketing.socials", company: 1, personal: 1 },
      { key: "marketing.orders", company: 1, personal: 0 },
    ]);
    // Not a Marketing tab.
    expect((await admin.call("GET", "/api/notes/places/tab/sales.network")).status).toBe(404);
  });

  it("filters exactly the requested New York dates across daylight saving", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    for (const [title, date, startTime] of [
      ["Mar 7 late", "2026-03-07", "23:30"],
      ["Mar 8 midnight", "2026-03-08", "00:00"],
      ["Mar 8 late", "2026-03-08", "23:30"],
      ["Mar 9 early", "2026-03-09", "00:30"],
      ["Oct 31 late", "2026-10-31", "23:30"],
      ["Nov 1 midnight", "2026-11-01", "00:00"],
      ["Nov 1 late", "2026-11-01", "23:30"],
      ["Nov 2 midnight", "2026-11-02", "00:00"],
    ])
      await admin.post<FlowEvent>(
        "/api/events",
        newEvent(owner.id, { title, date, startTime }),
      );
    const titles = async (query: string) =>
      (await admin.get<FlowEvent[]>(`/api/events?${query}`)).map((e) => e.title);
    // March 8 is 23 hours long and November 1 is 25.
    expect(await titles("from=2026-03-08&to=2026-03-08")).toEqual([
      "Mar 8 midnight",
      "Mar 8 late",
    ]);
    expect(await titles("from=2026-11-01&to=2026-11-01")).toEqual([
      "Nov 1 midnight",
      "Nov 1 late",
    ]);
  });

  it("ignores an impossible date filter instead of rolling it over", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { date: "2026-03-01" }),
    );
    // 2026-02-31 used to become March 3, which hid the March 1 event.
    expect(await admin.get<FlowEvent[]>("/api/events?from=2026-02-31")).toHaveLength(1);
    expect(
      (await admin.call("POST", "/api/events", newEvent(owner.id, { date: "2026-02-31" })))
        .status,
    ).toBe(400);
  });

  it("keeps an overnight event's end time across daylight saving", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    for (const [date, startTime, endTime, startsAt, endsAt] of [
      // Spring forward: 3 am on March 8 is EDT.
      ["2026-03-07", "22:00", "03:00", "2026-03-08T03:00:00.000Z", "2026-03-08T07:00:00.000Z"],
      // Fall back: 3 am on November 1 is EST.
      ["2026-10-31", "22:00", "03:00", "2026-11-01T02:00:00.000Z", "2026-11-01T08:00:00.000Z"],
      // An ordinary overnight event and a same-day one are unchanged.
      ["2026-11-14", "21:00", "01:00", "2026-11-15T02:00:00.000Z", "2026-11-15T06:00:00.000Z"],
      ["2026-03-08", "01:00", "04:00", "2026-03-08T06:00:00.000Z", "2026-03-08T08:00:00.000Z"],
    ]) {
      const event = await admin.post<FlowEvent>(
        "/api/events",
        newEvent(owner.id, { date, startTime, endTime }),
      );
      expect(event).toMatchObject({ date, startTime, endTime, startsAt, endsAt });
    }
  });

  it("rejects a time clocks skip in spring and keeps the first of a repeated fall time", async () => {
    const owner = await admin.post<Client>("/api/clients", newClient());
    for (const overrides of [
      { date: "2026-03-08", startTime: "02:30" },
      { date: "2026-03-08", startTime: "01:00", endTime: "02:30" },
      // Overnight into the skipped hour.
      { date: "2026-03-07", startTime: "22:00", endTime: "02:30" },
    ]) {
      const response = await admin.call("POST", "/api/events", newEvent(owner.id, overrides));
      expect(response.status).toBe(400);
      expect((await response.json()).error.message).toMatch(/doesn't exist on 2026-03-08/);
    }
    expect(await admin.get<FlowEvent[]>("/api/events")).toEqual([]);

    // 1:30 am on November 1 happens twice; it stays the first (EDT) one.
    const repeated = await admin.post<FlowEvent>(
      "/api/events",
      newEvent(owner.id, { date: "2026-11-01", startTime: "01:30", endTime: "01:45" }),
    );
    expect(repeated).toMatchObject({
      date: "2026-11-01",
      startTime: "01:30",
      endTime: "01:45",
      startsAt: "2026-11-01T05:30:00.000Z",
      endsAt: "2026-11-01T05:45:00.000Z",
    });
  });
});

it("writes a domain event in the same transaction as each new client", async () => {
  await admin.post<Client>("/api/clients", newClient());
  const [row] = await db.select().from(clients);
  const queued = await db.select().from(jobs);
  expect(queued.map((job) => job.payload)).toContainEqual({ entityId: row.id });
});

// Exercise the actual API and persisted snapshots for every role and
// employment type, including the client embedded in an event hub.
it("projects contacts consistently in records, event hubs and historical values", async () => {
  const owner = await sam.post<Client>("/api/clients", newClient());
  const venue = await admin.post<Venue>("/api/venues", newVenue());
  const event = await sam.post<FlowEvent>(
    "/api/events",
    newEvent(owner.id, { venueId: venue.id }),
  );
  await setLeads(event.id, people.sam, []);
  const cases = roles.flatMap((role) =>
    employmentTypes.map((employmentType) => {
      // signedInAs makes any part-time user Part-time Staff.
      const actual = employmentType === "part_time" ? "part_time_staff" : role;
      return {
        who: signedInAs(people.sam, role, employmentType),
        ft: actual !== "part_time_staff",
        opensClients: ["admin", "software_engineer", "technical", "sales_manager", "salesperson"].includes(actual),
      };
    }));
  const hubs = new Map<(typeof cases)[number], EventHub>();
  for (const one of cases) {
    const { who, ft } = one;
    const hub = await who.get<EventHub>(`/api/events/${event.id}/hub`);
    hubs.set(one, hub);
    const venueView = await who.get<Venue>(`/api/venues/${venue.id}`);
    const venueHistory = await who.get<HistoryEntry[]>(
      `/api/venues/${venue.id}/history`,
    );
    // Part-time staff get no contact details: not in the hub, not on the
    // venue and not in its history.
    const partTimeHub = ft ? "" : JSON.stringify(hub);
    expect(partTimeHub).not.toContain("olivia@juniper.example");
    expect(partTimeHub).not.toContain("(202) 555-0101");
    expect(venueView.contacts?.length ?? null).toBe(ft ? 1 : null);
    expect(venueHistory.some((entry) => "contacts" in entry.changes)).toBe(ft);
  }
  for (const one of cases.filter((one) => one.opensClients)) {
    const { who, ft } = one;
    const clientView = await who.get<Client>(`/api/clients/${owner.id}`);
    expect(clientView.contacts[0].email).toBe(
      ft ? "olivia@juniper.example" : null,
    );
    expect(hubs.get(one)!.client?.contacts).toEqual(clientView.contacts);
    const history = await who.get<HistoryEntry[]>(
      `/api/clients/${owner.id}/history`,
    );
    expect(JSON.stringify(history).includes("olivia@juniper.example")).toBe(
      ft,
    );
  }
  for (const one of cases.filter((one) => !one.opensClients)) expect(hubs.get(one)!.client).toBeNull();
});
