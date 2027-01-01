import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import { eventSchema, type Client, type FlowEvent } from "../../../shared/core-records";
import type { EventHub } from "../../../shared/event-hub";
import type { Lead } from "../../../shared/leads";
import type { ProposalDetail } from "../../../shared/proposals";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { CHANGED_AREAS_HEADER } from "../../../shared/realtime";
import { createImportedLead } from "../../../worker/records/settings/import-leads";
import { createLead } from "../../../worker/records/leads/leads";
import { changeLeadStatusTx } from "../../../worker/records/leads/lead-status";
import { defaultMatrix, setPolicyMatrix, type AreaKey } from "../../../shared/role-permissions";
import { importLeadInputSchema } from "../../../shared/import-file-match";

// A lead reaching Closing or Closed makes its event and BEO, once; the two then
// move together: a lead moved back or lost cancels the event and keeps the BEO,
// and an event a person cancels moves its lead to Lost. Synthetic people and records only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
// File storage settings, so a proposal with an uploaded version can be read back.
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};

const people = {
  admin: "c8970000-0000-4000-8000-000000000001",
  sam: "c8970000-0000-4000-8000-000000000002",
  alex: "c8970000-0000-4000-8000-000000000003",
};
const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { actor, call, send };
};
const admin = as(people.admin, "admin");
const sam = as(people.sam, "salesperson");
const alex = as(people.alex, "salesperson");

// Salespeople may only read this area, every record of it, until the next test.
const salespeopleAt = (area: AreaKey) =>
  setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, [area]: "read" } });

const clean = async () => {
  setPolicyMatrix(null);
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, notifications, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.delete(schema.taskAssignees);
  await db.delete(schema.taskManagers);
  await db.delete(schema.tasks);
  await db.delete(schema.taskTemplateItems);
  await db.delete(schema.taskTemplates);
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.insert(schema.users).values(Object.entries(people).map(([name, id]) => ({
    id, email: `${name}.${id}@example.test`, name: `Synthetic ${name}`, role: name === "admin" ? "admin" as const : "salesperson" as const, mobile: "", status: "active" as const,
  }))).onConflictDoUpdate({ target: schema.users.id, set: { status: "active", archivedAt: null } });
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await client.end();
});

const newLead = (extra: Record<string, unknown> = {}) =>
  sam.send<Lead>("POST", "/api/leads", {
    name: "Jordan Example", email: "jordan@example.test", source: "Phone", eventName: "Fall gala", eventDate: "2027-03-14",
    guestCount: 80, location: "100 Sample St", eventType: "Gala", ...extra,
  }, 201);
// Any status from any status, as the lead's own page does.
const move = (lead: { id: string }, status: string, extra: Record<string, unknown> = {}) =>
  admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status, reason: status === "lost" ? "Went elsewhere" : "", override: true, ...extra });
const eventsOf = (leadId: string) => db.select().from(schema.events).where(eq(schema.events.leadId, leadId));
const beosOf = (eventId: string) => db.select().from(schema.beos).where(eq(schema.beos.eventId, eventId));
const listed = async () => (await admin.send<FlowEvent[]>("GET", "/api/events?heading=events")).map((event) => event.id);
const runJobs = async () => {
  const registry = createJobRegistry();
  await runDueJobs(db, registry, { maxAttempts: 1 });
  await runDueJobs(db, registry, { maxAttempts: 1 });
};

// A proposal with an uploaded version and its confirmed mapping, sent to the client.
async function sentProposal(lead: Lead) {
  const proposal = await sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Gala dinner" }, 201);
  const [version] = await db.insert(schema.proposalVersions).values({
    proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
    docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
  }).returning();
  await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  const data: ProposalMapping = {
    versionId: version.id, totalCents: null, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
  };
  await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data });
  return { proposal, version };
}

describe("making the event", () => {
  it("makes a Pending event, linked both ways, with a BEO built from the proposal, when a lead at Negotiation moves to Closing", async () => {
    const lead = await newLead();
    const { proposal, version } = await sentProposal(lead);
    await move(lead, "p_sent");
    await move(lead, "negotiation");
    expect(await eventsOf(lead.id)).toEqual([]);

    const closing = await move(lead, "closing", { paymentMethod: "check" });
    const [event] = await eventsOf(lead.id);
    expect(closing.eventCreated).toEqual({ id: event.id, name: "Fall gala" });
    expect(closing.event).toMatchObject({ id: event.id, name: "Fall gala", status: "pending", canceled: false });
    expect(event).toMatchObject({
      status: "pending", title: "Fall gala", eventType: "Gala", guestCount: 80, address: "100 Sample St", dateTbd: false,
      leadId: lead.id, assignedSalespersonId: people.sam, paymentMethod: "check",
    });
    expect(event.startsAt.toISOString().slice(0, 10)).toBe("2027-03-14");
    const [stored] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
    expect(stored.eventId).toBe(event.id);
    // The client: made from the lead's contact, on the lead and the event alike.
    expect(event.clientId).not.toBeNull();
    expect(stored.clientId).toBe(event.clientId);
    const [made] = await db.select().from(schema.clients).where(eq(schema.clients.id, event.clientId!));
    expect(made.name).toBe("Jordan Example");
    expect(await db.select({ userId: schema.eventSalespeople.userId }).from(schema.eventSalespeople).where(eq(schema.eventSalespeople.eventId, event.id)))
      .toEqual([{ userId: people.sam }]);
    // The BEO, from that proposal.
    const [beo] = await beosOf(event.id);
    expect(beo).toMatchObject({ sourceProposalId: proposal.id, sourceVersionId: version.id });
    // The event's history and audit say where it came from, by Flowbase.
    const history = await db.select().from(schema.eventStatusHistory).where(eq(schema.eventStatusHistory.eventId, event.id));
    expect(history).toEqual([expect.objectContaining({ fromStatus: null, toStatus: "pending", reason: "From lead Fall gala", manual: false, createdBy: null })]);
    const [audit] = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, event.id), eq(schema.auditLog.entityType, "event"), eq(schema.auditLog.action, "create")));
    expect(audit.createdBy).toBeNull();
    expect(JSON.stringify(audit.changes)).toContain("From lead Fall gala");
    const types = (await db.select({ type: schema.jobs.type }).from(schema.jobs)).map((job) => job.type);
    expect(types).toContain("event:lead.event_created");
    // The event page reads its lead, and the Events list shows it.
    expect(await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).toMatchObject({ status: "pending", lead: { id: lead.id, status: "closing" } });
    expect(await listed()).toEqual([event.id]);
  });

  it("makes a Confirmed event with a blank BEO and no tasks when a lead at Inquiry moves straight to Closed", async () => {
    await admin.send("POST", "/api/tasks/templates", {
      name: "Every event", autoAdd: "all", items: [{ title: "Order linens", type: "production", offsetDays: -2, time: "09:00" }],
    }, 201);
    const lead = await newLead();
    const closed = await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    expect(closed.eventCreated).toEqual({ id: event.id, name: "Fall gala" });
    expect(event).toMatchObject({ status: "preparation", leadId: lead.id });
    const [beo] = await beosOf(event.id);
    expect(beo).toMatchObject({ sourceProposalId: null, document: null });
    await runJobs();
    // A matching template only suggests its tasks: none are made.
    expect(await db.select().from(schema.tasks).where(eq(schema.tasks.eventId, event.id))).toEqual([]);
    // The preparation steps made no second BEO.
    expect(await beosOf(event.id)).toHaveLength(1);
  });

  it("makes an event with no date yet for a lead with no date, named for the person when the lead has no event name", async () => {
    const lead = await newLead({ eventName: "", eventDate: null });
    const closing = await move(lead, "closing");
    expect(closing.eventCreated?.name).toBe("Jordan Example");
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({ title: "Jordan Example", dateTbd: true, status: "pending" });
  });

  it("says whether the person can open the event: not one of someone else's, nor a deleted one", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const opens = async (who: typeof sam) => (await who.send<Lead>("GET", `/api/leads/${lead.id}`)).event?.opens;
    expect(await opens(sam)).toBe(true);
    // The Leads table's rows and the Dashboard say the same.
    expect((await sam.send<Lead[]>("GET", "/api/leads")).find((row) => row.id === lead.id)?.event).toMatchObject({ id: event.id, opens: true });
    await db.update(schema.leads).set({ status: "p_sent" }).where(eq(schema.leads.id, lead.id));
    const mine = async () => (await sam.send<{ myLeads: { id: string; eventId: string | null }[] }>("GET", "/api/home/dashboard/leads")).myLeads.find((row) => row.id === lead.id)?.eventId;
    expect(await mine()).toBe(event.id);
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, event.id));
    expect(await opens(sam)).toBe(true);
    await db.delete(schema.eventSalespeople).where(eq(schema.eventSalespeople.eventId, event.id));
    await db.update(schema.events).set({ assignedSalespersonId: people.admin }).where(eq(schema.events.id, event.id));
    expect(await opens(sam)).toBe(false);
    expect(await mine()).toBeNull();
    expect(await opens(admin)).toBe(true);
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, event.id));
    expect(await opens(admin)).toBe(false);
  });

  it("uses the client the lead already has", async () => {
    const owner = await sam.send<{ id: string }>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] }, 201);
    const lead = await newLead();
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientId: owner.id });
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    expect(event.clientId).toBe(owner.id);
    expect(await db.select({ id: schema.clients.id }).from(schema.clients)).toEqual([{ id: owner.id }]);
  });
});

describe("keeping the two in step", () => {
  it("moves the event to Confirmed when the lead moves from Closing to Closed, and back, with one BEO throughout", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const [beo] = await beosOf(event.id);
    const closed = await move(lead, "closed");
    expect(closed.eventCreated).toBeNull();
    expect(closed.event).toMatchObject({ id: event.id, status: "preparation" });
    expect(await eventsOf(lead.id)).toHaveLength(1);
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
    await runJobs();
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
    expect((await move(lead, "closing")).event).toMatchObject({ id: event.id, status: "pending" });
  });

  it("cancels the event when the lead moves back to Negotiation, keeps its BEO as a draft, and brings the same event back at Closing", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const [beo] = await beosOf(event.id);
    await db.insert(schema.payments).values({ eventId: event.id, method: "check", amountCents: 50_000, receivedOn: "2027-01-05" });

    const back = await move(lead, "negotiation");
    expect(back.event).toMatchObject({ id: event.id, status: "canceled", canceled: true });
    expect(await listed()).toEqual([]);
    expect(await beosOf(event.id)).toEqual([expect.objectContaining({ id: beo.id, archivedAt: null })]);
    expect(await db.select().from(schema.payments).where(eq(schema.payments.eventId, event.id))).toHaveLength(1);
    const history = await db.select().from(schema.eventStatusHistory).where(eq(schema.eventStatusHistory.eventId, event.id));
    expect(history.find((row) => row.toStatus === "canceled")).toMatchObject({ reason: "Lead moved to Negotiation", manual: false });

    const again = await move(lead, "closing");
    expect(again.eventCreated).toBeNull();
    expect(again.event).toMatchObject({ id: event.id, status: "pending", canceled: false });
    expect(await eventsOf(lead.id)).toHaveLength(1);
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
    expect(await listed()).toEqual([event.id]);
  });

  it("cancels the event the same way when a Closed lead is lost", async () => {
    const lead = await newLead();
    await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    const [beo] = await beosOf(event.id);
    const lost = await move(lead, "lost");
    expect(lost).toMatchObject({ status: "lost", event: { id: event.id, status: "canceled", canceled: true } });
    expect(await listed()).toEqual([]);
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
  });

  it("moves the lead to Closed when its event is changed from Pending to Confirmed, and back, in the same save", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const prepared = await admin.send<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "preparation", reason: "" });
    expect(prepared).toMatchObject({ status: "preparation", lead: { id: lead.id, status: "closed" } });
    expect((await admin.send<Lead>("GET", `/api/leads/${lead.id}`)).status).toBe("closed");
    // One row on each side: nothing bounced back.
    const leadRows = await db.select().from(schema.leadStatusHistory).where(eq(schema.leadStatusHistory.leadId, lead.id));
    expect(leadRows.filter((row) => row.toStatus === "closed")).toHaveLength(1);
    const eventRows = await db.select().from(schema.eventStatusHistory).where(eq(schema.eventStatusHistory.eventId, event.id));
    expect(eventRows.filter((row) => row.toStatus === "preparation")).toHaveLength(1);
    await admin.send<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "pending", reason: "" });
    expect((await admin.send<Lead>("GET", `/api/leads/${lead.id}`)).status).toBe("closing");
  });

  it("leaves a Finished event Finished when its lead moves", async () => {
    const lead = await newLead();
    await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    await admin.send<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "finished", reason: "" });
    expect((await admin.send<Lead>("GET", `/api/leads/${lead.id}`)).status).toBe("closed");
    await move(lead, "closing");
    expect((await eventsOf(lead.id))[0].status).toBe("finished");
  });
});

describe("details a lead and its event share", () => {
  const eventEdit = (event: FlowEvent, changes: Record<string, unknown>) => ({
    title: event.title, date: event.date, startTime: event.startTime, endTime: event.endTime, clientId: event.client?.id ?? null, pocContactId: event.pocContactId,
    venueId: event.venue?.id ?? null, address: event.address, eventType: event.eventType, serviceType: event.serviceType, foodServiceStyle: event.foodServiceStyle,
    guestCount: event.guestCount, servingsCount: event.servingsCount, updatedAt: event.updatedAt, ...changes,
  });
  const updatesOf = (entityType: string, entityId: string) => db.select().from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityType, entityType), eq(schema.auditLog.entityId, entityId), eq(schema.auditLog.action, "update")));
  const leadRow = async (id: string) => (await db.select().from(schema.leads).where(eq(schema.leads.id, id)))[0];
  // A lead at Closing with its Pending event.
  const pair = async (extra: Record<string, unknown> = {}) => {
    const lead = await newLead(extra);
    await move(lead, "closing");
    const [{ id }] = await eventsOf(lead.id);
    return { lead, id, event: await admin.send<FlowEvent>("GET", `/api/events/${id}`) };
  };
  const newVenue = (name: string, address: string) => admin.send<{ id: string }>("POST", "/api/venues", { name, address }, 201);

  it("changes the event's date and guests with the lead's, in the event's history", async () => {
    const { lead, id, event } = await pair();
    const saved = await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, {
      guestCount: 95, eventDate: "2027-02-20", eventTime: "17:30", location: "9 Synthetic Pier",
      was: { guestCount: 80, eventDate: "2027-03-14", eventTime: null, location: "100 Sample St" },
    });
    expect(saved).toMatchObject({ guestCount: 95, eventDate: "2027-02-20" });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({
      guestCount: 95, date: "2027-02-20", startTime: "17:30", address: "9 Synthetic Pier", title: event.title,
    });
    const history = await updatesOf("event", id);
    expect(history.some((row) => row.createdBy === people.sam && row.changes.guestCount?.after === 95 && row.changes.date?.after === "2027-02-20")).toBe(true);
  });

  it("changes the lead's venue with the event's, in the lead's history", async () => {
    const { lead, id, event } = await pair();
    const venue = await newVenue("The Synthetic Glasshouse", "100 Garden Way");
    await sam.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, { venueId: venue.id, address: "100 Garden Way" }));
    expect(await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).toMatchObject({ venueId: venue.id, location: "100 Garden Way", guestCount: 80, eventDate: "2027-03-14" });
    const history = await sam.send<{ changes: { field: string }[] }[]>("GET", `/api/leads/${lead.id}/history`);
    expect(JSON.stringify(history)).toContain("100 Garden Way");
  });

  it("shares the name, client, times, type and service style both ways", async () => {
    const { lead, id, event } = await pair({ foodServiceStyle: "Plated" });
    const client = await admin.send<Client>("POST", "/api/clients", { name: "Synthetic Juniper", kind: "organization", salespeopleIds: [people.sam],
      contacts: [{ name: "Olivia Example", role: "primary_poc", phone: "(202) 555-0101" }] }, 201);
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, {
      title: "Winter gala", startTime: "18:00", endTime: "22:00", eventType: "Wedding", foodServiceStyle: "Buffet", clientId: client.id, pocContactId: client.contacts[0].id,
    }));
    expect(await leadRow(lead.id)).toMatchObject({
      eventName: "Winter gala", startTime: "18:00", endTime: "22:00", eventType: "Wedding", foodServiceStyle: "Buffet", clientId: client.id, pocContactId: client.contacts[0].id,
    });
    // Another client takes its own contact with it: the old one is never left on the event.
    const other = await admin.send<Client>("POST", "/api/clients", { name: "Synthetic Cedar", kind: "organization", salespeopleIds: [people.sam], contacts: [] }, 201);
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventName: "Spring gala", eventTime: "17:00", eventEndTime: "21:00", eventType: "Gala", foodServiceStyle: "", clientId: other.id });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({
      title: "Spring gala", startTime: "17:00", endTime: "21:00", eventType: "Gala", foodServiceStyle: "", client: { id: other.id }, pocContactId: null,
    });
    expect((await updatesOf("event", id)).some((row) => row.createdBy === people.sam && row.changes.title?.after === "Spring gala")).toBe(true);
  });

  it("saves the lead and its event together: a change the event can't take changes neither", async () => {
    const { lead, id, event } = await pair();
    // 2:30 AM doesn't exist on the event's date (the clocks go forward).
    const refused = await sam.call("PUT", `/api/leads/${lead.id}`, { guestCount: 95, budget: "$20,000", eventTime: "02:30" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toContain("doesn't exist");
    expect(await leadRow(lead.id)).toMatchObject({ guestCount: 80, startTime: null, budget: "" });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ guestCount: event.guestCount, startsAt: event.startsAt });
  });

  it("changes the lead only while its event is Canceled, also once the lead brings it back", async () => {
    const { lead, id } = await pair();
    await move(lead, "negotiation");
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventName: "Spring gala", guestCount: 95, foodServiceStyle: "Buffet" });
    expect(await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).toMatchObject({ eventName: "Spring gala", guestCount: 95, foodServiceStyle: "Buffet" });
    expect((await eventsOf(lead.id))[0]).toMatchObject({ status: "canceled", title: "Fall gala", guestCount: 80, foodServiceStyle: "" });
    await move(lead, "closing");
    expect((await eventsOf(lead.id))[0]).toMatchObject({ id, status: "pending", title: "Fall gala", guestCount: 80 });
  });

  it("keeps what changed on the event since the lead was opened, and refuses a field changed since", async () => {
    const { lead, id, event } = await pair();
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, { guestCount: 140 }));
    // The page opened with 80 guests and changes the date.
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventDate: "2027-02-20", was: { eventDate: "2027-03-14" } });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ guestCount: 140, date: "2027-02-20" });
    expect(await leadRow(lead.id)).toMatchObject({ guestCount: 140, eventDate: "2027-02-20" });
    const stale = await sam.call("PUT", `/api/leads/${lead.id}`, { guestCount: 90, was: { guestCount: 80 } });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.code).toBe("STALE");
    expect((await leadRow(lead.id)).guestCount).toBe(140);
  });

  it("leaves the event's date and times when the lead's are cleared", async () => {
    const { lead, id, event } = await pair();
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, { startTime: "18:00", endTime: "22:00" }));
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventDate: null, eventTime: null, eventEndTime: null });
    expect(await leadRow(lead.id)).toMatchObject({ eventDate: null, startTime: null, endTime: null });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ date: "2027-03-14", startTime: "18:00", endTime: "22:00", dateTbd: false });
  });

  it("dates an event that had no date yet with the lead's, on its received day too", async () => {
    const { lead, id, event } = await pair({ eventDate: null });
    expect(event.dateTbd).toBe(true);
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventDate: event.date });
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ date: event.date, dateTbd: false });
  });

  it("a start time alone gives an event with no date yet no date, from its lead's page or its own", async () => {
    const { lead, id, event } = await pair({ eventDate: null });
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { eventTime: "17:30", was: { eventTime: null } });
    const timed = await admin.send<FlowEvent>("GET", `/api/events/${id}`);
    expect(timed).toMatchObject({ date: event.date, startTime: "17:30", dateTbd: true });
    expect(await leadRow(lead.id)).toMatchObject({ eventDate: null, startTime: "17:30" });
    // The list sends the event's date back as it is.
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(timed, { startTime: "18:00" }));
    const retimed = await admin.send<FlowEvent>("GET", `/api/events/${id}`);
    expect(retimed).toMatchObject({ startTime: "18:00", dateTbd: true });
    expect(await leadRow(lead.id)).toMatchObject({ eventDate: null, startTime: "18:00" });
    // The event page says when the date was filled in, with the stand-in date too.
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(retimed, { dated: true }));
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ date: event.date, dateTbd: false });
    expect(await leadRow(lead.id)).toMatchObject({ eventDate: event.date, startTime: "18:00" });
  });

  it("another date is the date of an event with none yet, and its lead's", async () => {
    const { lead, id, event } = await pair({ eventDate: null });
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, { date: "2027-05-02" }));
    expect(await admin.send<FlowEvent>("GET", `/api/events/${id}`)).toMatchObject({ date: "2027-05-02", dateTbd: false });
    expect(await leadRow(lead.id)).toMatchObject({ eventDate: "2027-05-02" });
  });

  it("leaves an empty address empty when something else is saved, and takes a picked venue's", async () => {
    const venue = await newVenue("Synthetic Loft", "7 Loft Lane");
    const { lead, id } = await pair({ location: "" });
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { venueId: venue.id });
    expect((await eventsOf(lead.id))[0]).toMatchObject({ venueId: venue.id, address: "" });
    const open = await admin.send<FlowEvent>("GET", `/api/events/${id}`);
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(open, { guestCount: 95 }));
    expect((await eventsOf(lead.id))[0]).toMatchObject({ guestCount: 95, address: "" });
    expect(await leadRow(lead.id)).toMatchObject({ guestCount: 95, location: "" });
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { guestCount: 100 });
    expect((await eventsOf(lead.id))[0]).toMatchObject({ guestCount: 100, address: "" });

    const other = await newVenue("Synthetic Pavilion", "8 Pavilion Way");
    const again = await admin.send<FlowEvent>("GET", `/api/events/${id}`);
    await admin.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(again, { venueId: other.id }));
    expect((await eventsOf(lead.id))[0]).toMatchObject({ venueId: other.id, address: "8 Pavilion Way" });
    expect(await leadRow(lead.id)).toMatchObject({ venueId: other.id, location: "8 Pavilion Way" });
  });

  it("writes the guests and address of the proposal's mapping on the lead too, when the event is made", async () => {
    const lead = await newLead();
    const { proposal } = await sentProposal(lead);
    const [stored] = await db.select().from(schema.proposalMappings).where(eq(schema.proposalMappings.proposalId, proposal.id));
    await db.update(schema.proposalMappings).set({
      data: { ...stored.data, fields: { guestCount: { value: "150", sourceBlockId: null }, address: { value: "12 Harbor Way", sourceBlockId: null } } },
    }).where(eq(schema.proposalMappings.id, stored.id));
    await move(lead, "closing");
    expect((await eventsOf(lead.id))[0]).toMatchObject({ guestCount: 150, address: "12 Harbor Way" });
    expect(await leadRow(lead.id)).toMatchObject({ guestCount: 150, location: "12 Harbor Way", eventName: "Fall gala" });
  });

  it("an inquiry its source sends again leaves the shared details alone once the lead has an event", async () => {
    const inquiry = {
      channel: "webhook" as const, source: "Bark", sourceLeadId: "resent-1", name: "Riley Example", email: "riley@example.test", phone: "",
      eventDate: "2027-06-12", guestCount: 80, location: "1 Sample St", eventType: "Gala", message: "First",
    };
    const { id: leadId } = await createLead(db, inquiry);
    const again = { ...inquiry, eventDate: "2027-07-01", guestCount: 200, location: "2 Sample St", eventType: "Wedding" };
    // With no event yet the lead takes all of it.
    await createLead(db, { ...inquiry, guestCount: 90 });
    expect(await leadRow(leadId)).toMatchObject({ guestCount: 90 });
    await move({ id: leadId }, "closing");
    expect(await createLead(db, { ...again, message: "Second" })).toEqual({ id: leadId, created: false });
    expect(await leadRow(leadId)).toMatchObject({ eventDate: "2027-06-12", guestCount: 90, location: "1 Sample St", eventType: "Gala", message: "Second" });
    const [event] = await eventsOf(leadId);
    expect(event).toMatchObject({ guestCount: 90, address: "1 Sample St", eventType: "Gala" });
  });

  it("tells other people's open pages which other lists a save changed", async () => {
    const { lead, id } = await pair();
    const areas = (response: Response) => (response.headers.get(CHANGED_AREAS_HEADER) ?? "").split(",");
    const plain = await sam.call("PUT", `/api/leads/${lead.id}`, { budget: "$20,000" });
    for (const area of ["clients", "tasks", "inventory", "production"]) expect(areas(plain)).not.toContain(area);
    const moved = await sam.call("PUT", `/api/leads/${lead.id}`, { eventDate: "2027-04-01" });
    expect(areas(moved)).toEqual(expect.arrayContaining(["tasks", "inventory", "production"]));
    const phoned = await sam.call("PUT", `/api/leads/${lead.id}`, { clientContact: { phone: "(202) 555-0143" } });
    expect(phoned.status, await phoned.clone().text()).toBe(200);
    expect(areas(phoned)).toContain("clients");
    const open = await sam.send<FlowEvent>("GET", `/api/events/${id}`);
    const emailed = await sam.call("PUT", `/api/events/${id}`, eventEdit(open, { clientContact: { email: "new@example.test" } }));
    expect(emailed.status, await emailed.clone().text()).toBe(200);
    expect(areas(emailed)).toContain("clients");
  });

  it("leaves a record the person can't open as it is, and refuses one they can't change", async () => {
    const { lead, id, event } = await pair();
    // Alex is on the event and not on its lead.
    await db.insert(schema.eventSalespeople).values({ eventId: id, userId: people.alex, position: 1 });
    expect(await alex.send<EventHub>("GET", `/api/events/${id}/hub`)).toMatchObject({ leadAccess: "none" });
    expect((await alex.call("GET", `/api/leads/${lead.id}`)).status).toBe(404);
    const saved = await alex.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(event, { guestCount: 120 }));
    expect(saved.guestCount).toBe(120);
    expect((await leadRow(lead.id)).guestCount).toBe(80);
    expect(await sam.send<EventHub>("GET", `/api/events/${id}/hub`)).toMatchObject({ leadAccess: "change" });

    // Salespeople who read leads and don't change them.
    salespeopleAt("leads");
    const current = await sam.send<FlowEvent>("GET", `/api/events/${id}`);
    const refused = await sam.call("PUT", `/api/events/${id}`, eventEdit(current, { guestCount: 60 }));
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toContain("you can't change that lead");
    expect((await eventsOf(lead.id))[0].guestCount).toBe(120);
    // What the two don't share still saves.
    await sam.send<FlowEvent>("PUT", `/api/events/${id}`, eventEdit(current, { servingsCount: 130 }));
    // And the other way round, for events.
    salespeopleAt("events");
    const other = await sam.call("PUT", `/api/leads/${lead.id}`, { guestCount: 60 });
    expect(other.status).toBe(403);
    expect((await other.json()).error.message).toContain("you can't change events");
    expect((await leadRow(lead.id)).guestCount).toBe(80);
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { budget: "$20,000" });
  });

  it("keeps an internal event's type and missing client off its lead", async () => {
    const venue = await newVenue("Synthetic Hall", "5 Hall Road");
    const event = await admin.send<FlowEvent>("POST", "/api/events", { title: "Team night", date: "2027-05-01", startTime: "17:00", eventType: "Internal" }, 201);
    const saved = await admin.send<FlowEvent>("PUT", `/api/events/${event.id}`, eventEdit(event, { title: "Staff night", venueId: venue.id }));
    expect(saved).toMatchObject({ title: "Staff night", internal: true, client: null, venue: { id: venue.id }, address: "5 Hall Road" });
  });
});

describe("the client's phone and email from a lead's or an event's page", () => {
  const contactOf = async (clientId: string) => (await admin.send<Client>("GET", `/api/clients/${clientId}`)).contacts[0];

  it("saves a phone on the client's record from either page, in the client's history, and on the lead with no client record", async () => {
    const lead = await newLead();
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { phone: "(202) 555-0199" });
    expect(await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).toMatchObject({ clientId: null, phone: "(202) 555-0199" });

    await move(lead, "closing");
    const { clientId, event } = await sam.send<Lead>("GET", `/api/leads/${lead.id}`);
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientContact: { phone: "(202) 555-0142", was: { phone: "(202) 555-0199" } } });
    expect(await contactOf(clientId!)).toMatchObject({ phone: "(202) 555-0142", email: "jordan@example.test" });
    // The lead's own number, what the inquiry came with, stays.
    expect((await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).phone).toBe("(202) 555-0199");

    const open = await sam.send<FlowEvent>("GET", `/api/events/${event!.id}`);
    const input = { title: open.title, date: open.date, startTime: open.startTime, clientId, pocContactId: open.pocContactId, address: open.address, eventType: open.eventType, guestCount: open.guestCount, updatedAt: open.updatedAt };
    await sam.send<FlowEvent>("PUT", `/api/events/${event!.id}`, { ...input, clientContact: { email: "jordan.new@example.test" } });
    expect(await contactOf(clientId!)).toMatchObject({ phone: "(202) 555-0142", email: "jordan.new@example.test" });
    const history = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "client"), eq(schema.auditLog.entityId, clientId!), eq(schema.auditLog.action, "update")));
    expect(history.filter((row) => row.createdBy === people.sam)).toHaveLength(2);

    const stale = await sam.call("PUT", `/api/leads/${lead.id}`, { guestCount: 70, clientContact: { phone: "(202) 555-0100", was: { phone: "(202) 555-0199" } } });
    expect(stale.status).toBe(409);
    expect((await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).guestCount).toBe(80);
  });

  it("refuses a person who may not change clients, and saves nothing", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const { clientId } = await sam.send<Lead>("GET", `/api/leads/${lead.id}`);
    salespeopleAt("clients");
    expect((await sam.call("PUT", `/api/leads/${lead.id}`, { guestCount: 70, clientContact: { phone: "(202) 555-0100" } })).status).toBe(403);
    expect(await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).toMatchObject({ guestCount: 80 });
    expect((await contactOf(clientId!)).phone).toBe("");
  });

  it("keeps a name, phone and email typed on an event with no client record on its lead", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [{ id }] = await eventsOf(lead.id);
    const open = await sam.send<FlowEvent>("GET", `/api/events/${id}`);
    const input = { title: open.title, date: open.date, startTime: open.startTime, address: open.address, eventType: open.eventType, guestCount: open.guestCount };
    await sam.send<FlowEvent>("PUT", `/api/events/${id}`, { ...input, clientId: null, leadContact: { name: "Riley Example", phone: "(202) 555-0177" }, updatedAt: open.updatedAt });
    expect(await sam.send<Lead>("GET", `/api/leads/${lead.id}`)).toMatchObject({ clientId: null, name: "Riley Example", phone: "(202) 555-0177", eventName: "Fall gala" });
  });
});

describe("other ways a lead reaches Closing or Closed", () => {
  it("makes one event per lead when a list moves several leads to Closing", async () => {
    const first = await newLead({ name: "Avery Example", email: "avery@example.test", eventName: "Spring lunch" });
    const second = await newLead({ name: "Blake Example", email: "blake@example.test", eventName: "Summer dinner" });
    // A list sends one change per row, under the list's rules.
    for (const lead of [first, second])
      await admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closing", reason: "" });
    expect((await eventsOf(first.id)).map((event) => [event.title, event.status])).toEqual([["Spring lunch", "pending"]]);
    expect((await eventsOf(second.id)).map((event) => [event.title, event.status])).toEqual([["Summer dinner", "pending"]]);
  });

  it("makes the event of a lead with a sent proposal, which then is the event's", async () => {
    const lead = await newLead();
    const { proposal } = await sentProposal(lead);
    await move(lead, "negotiation", { override: true });
    await move(lead, "closing", { override: true });
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({ status: "pending" });
    expect((await beosOf(event.id))[0].sourceProposalId).toBe(proposal.id);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).eventId).toBe(event.id);
  });

  it("makes the event for a lead imported at Closed, with the client the import named", async () => {
    const result = await createImportedLead(db, { ...admin.actor, role: "software_engineer" }, importLeadInputSchema.parse({
      title: "Imported reunion", date: "2027-05-08", startTime: "17:00", status: "closed", client: { name: "Sample Family" },
    }));
    const [event] = await eventsOf(result.leadId);
    expect(event).toMatchObject({ status: "preparation", title: "Imported reunion", clientId: result.clientId });
    expect(await beosOf(event.id)).toHaveLength(1);
  });
});

describe("the BEO and what the proposal holds, whoever moved the lead", () => {
  // A lead nobody is behind: it arrived by itself and has no salesperson.
  const arrived = async () => {
    const { id } = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "arrived-1", name: "Riley Example", email: "riley@example.test", phone: "", eventDate: "2027-06-12",
    });
    await db.update(schema.leads).set({ startTime: "18:00", endTime: "22:00" }).where(eq(schema.leads.id, id));
    return { id };
  };
  // Its proposal, with a confirmed mapping that asks for two servers, made by nobody either.
  const staffedProposal = async (leadId: string) => {
    const proposal = await admin.send<ProposalDetail>("POST", "/api/proposals", { leadId, title: "Garden dinner" }, 201);
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id, createdBy: null }).where(eq(schema.proposals.id, proposal.id));
    const data: ProposalMapping = {
      versionId: version.id, totalCents: null, fields: {}, lines: [], staffing: [{ position: "Server", count: 2, notes: "", sourceBlockId: null }],
      timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
    };
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data });
    return proposal;
  };
  const slotsOf = (eventId: string) =>
    db.select({ position: schema.eventStaffSlots.position }).from(schema.eventStaffSlots)
      .innerJoin(schema.eventShifts, eq(schema.eventShifts.id, schema.eventStaffSlots.shiftId))
      .where(eq(schema.eventShifts.eventId, eventId));

  it("makes them, as the person who moved the lead, for a lead with no salesperson that nobody added", async () => {
    const lead = await arrived();
    const proposal = await staffedProposal(lead.id);
    await admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closing", reason: "" });
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({ status: "pending", assignedSalespersonId: null });
    expect(await beosOf(event.id)).toEqual([expect.objectContaining({ sourceProposalId: proposal.id, createdBy: people.admin })]);
    expect((await slotsOf(event.id)).map((slot) => slot.position)).toEqual(["Server", "Server"]);
  });

  it("makes the BEO as nobody's draft when no person stands behind the move, and the preparation step drafts one the same way", async () => {
    const lead = await arrived();
    await db.transaction((tx) => changeLeadStatusTx(tx, lead.id, { to: "closed", reason: "", manual: false, actor: null }));
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({ status: "preparation", assignedSalespersonId: null, createdBy: null });
    expect(await beosOf(event.id)).toEqual([expect.objectContaining({ createdBy: null })]);

    // The step that drafts the BEO, for an event that has none and nobody to own it.
    await db.delete(schema.beoAreas);
    await db.delete(schema.beoChecklistItems);
    await db.delete(schema.beoRunOfShow);
    await db.delete(schema.beos).where(eq(schema.beos.eventId, event.id));
    await runJobs();
    const [step] = await db.select().from(schema.eventPlanningSteps)
      .where(and(eq(schema.eventPlanningSteps.eventId, event.id), eq(schema.eventPlanningSteps.step, "beo_draft")));
    expect(step).toMatchObject({ status: "done", detail: "BEO draft created." });
    expect(await beosOf(event.id)).toEqual([expect.objectContaining({ createdBy: null })]);
  });
});

describe("an event that comes back from Canceled", () => {
  // A lead before Closing whose record already holds an event: Canceled, never booked, no BEO.
  const withCanceledEvent = async () => {
    const lead = await newLead();
    const [event] = await db.insert(schema.events).values({
      title: "Fall gala", startsAt: new Date("2027-03-14T22:00:00.000Z"), status: "canceled", leadId: lead.id, assignedSalespersonId: people.sam,
    }).returning();
    await db.update(schema.leads).set({ eventId: event.id }).where(eq(schema.leads.id, lead.id));
    return { lead, event };
  };

  it("gets the BEO it never had, from the proposal, and no second one after that", async () => {
    const { lead, event } = await withCanceledEvent();
    const { proposal, version } = await sentProposal(lead);
    expect(await beosOf(event.id)).toEqual([]);
    const closing = await move(lead, "closing");
    expect(closing.eventCreated).toBeNull();
    expect(closing.event).toMatchObject({ id: event.id, status: "pending" });
    const [beo] = await beosOf(event.id);
    expect(beo).toMatchObject({ sourceProposalId: proposal.id, sourceVersionId: version.id });
    await move(lead, "negotiation");
    await move(lead, "closed");
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
  });

  it("keeps the BEO it has, a deleted one too, and gets no other", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const [beo] = await beosOf(event.id);
    await move(lead, "negotiation");
    await db.update(schema.beos).set({ archivedAt: new Date() }).where(eq(schema.beos.id, beo.id));
    await move(lead, "closing");
    expect((await beosOf(event.id)).map((row) => row.id)).toEqual([beo.id]);
  });
});

describe("canceling a lead's event on the event", () => {
  const changeEvent = (eventId: string, status: string, reason = "Changed on the event", who = admin) =>
    who.call("POST", `/api/events/${eventId}/status`, { status, reason });
  const leadOf = (id: string) => admin.send<Lead>("GET", `/api/leads/${id}`);

  it("moves the lead to Lost with the reason, in the same save, from any status", async () => {
    for (const from of ["pending", "preparation", "finished"]) {
      const lead = await newLead({ email: `${from}@example.test` });
      await move(lead, "closing");
      const [event] = await eventsOf(lead.id);
      // A new event is Pending already.
      const moved = from === "pending" ? null : await changeEvent(event.id, from);
      expect(moved?.status ?? 200).toBe(200);
      const canceled = await changeEvent(event.id, "canceled", "Client moved away", sam);
      expect(canceled.status, await canceled.clone().text()).toBe(200);
      expect(await canceled.json()).toMatchObject({ status: "canceled", lead: { id: lead.id, status: "lost" } });
      expect(await leadOf(lead.id)).toMatchObject({ status: "lost", lostReason: "Client moved away" });
      const [change] = await db.select().from(schema.leadStatusHistory)
        .where(and(eq(schema.leadStatusHistory.leadId, lead.id), eq(schema.leadStatusHistory.toStatus, "lost")));
      expect(change).toMatchObject({ reason: "Client moved away", manual: true, createdBy: people.sam });
      expect(await eventsOf(lead.id)).toHaveLength(1);
      // One change of the event, not a second one sent back by the lead.
      expect(await db.select().from(schema.eventStatusHistory)
        .where(and(eq(schema.eventStatusHistory.eventId, event.id), eq(schema.eventStatusHistory.toStatus, "canceled")))).toHaveLength(1);
    }
  });

  it("needs the reason, and changes neither without it", async () => {
    const lead = await newLead();
    await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    expect((await changeEvent(event.id, "canceled", " ")).status).toBe(400);
    expect((await eventsOf(lead.id))[0].status).toBe("preparation");
    expect((await leadOf(lead.id)).status).toBe("closed");
  });

  it("cancels neither for someone who may change the event but not its lead, and says why", async () => {
    const lead = await newLead();
    await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    // The lead is someone else's now; the event is still Sam's.
    await db.delete(schema.leadSalespeople).where(eq(schema.leadSalespeople.leadId, lead.id));
    await db.update(schema.leads).set({ assignedSalespersonId: people.admin }).where(eq(schema.leads.id, lead.id));
    const refused = await changeEvent(event.id, "canceled", "Client moved away", sam);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe("The event wasn't canceled: its lead would move to Lost, and you can't change that lead.");
    expect((await eventsOf(lead.id))[0].status).toBe("preparation");
    expect((await leadOf(lead.id)).status).toBe("closed");
  });

  it("brings a canceled event back without moving its lead, and cancels it again with nothing more to ask", async () => {
    const lead = await newLead();
    await move(lead, "closed");
    const [event] = await eventsOf(lead.id);
    await move(lead, "lost");
    expect((await eventsOf(lead.id))[0].status).toBe("canceled");
    for (const status of ["preparation", "pending", "finished"]) {
      const back = await changeEvent(event.id, status, "");
      expect(back.status, status).toBe(200);
      expect(await back.json()).toMatchObject({ status, lead: { status: "lost" } });
    }
    expect((await changeEvent(event.id, "canceled", "")).status).toBe(200);
    expect(await leadOf(lead.id)).toMatchObject({ status: "lost", lostReason: "Went elsewhere" });
    // The lead still brings its event back too.
    expect((await move(lead, "closed")).event).toMatchObject({ id: event.id, status: "preparation" });
  });

  it("cancels an event with no lead with no reason needed, and brings it back", async () => {
    const event = await sam.send<FlowEvent>("POST", "/api/events", { title: "Walk-in tasting", date: "2027-04-02", startTime: "18:00" }, 201);
    expect((await changeEvent(event.id, "canceled", "")).status).toBe(200);
    expect((await changeEvent(event.id, "pending")).status).toBe(200);
    expect((await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).status).toBe("pending");
  });
});

describe("two people changing a lead and its event at once", () => {
  it("takes the lead before the event when the change starts on the event, as a change of the lead does", async () => {
    const lead = await newLead();
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const other = postgres(url, { max: 1 });
    try {
      let pending: Promise<Response> | undefined;
      await other.begin(async (held) => {
        // Someone's change of the lead is under way: it holds the lead.
        await held`select id from leads where id = ${lead.id} for update`;
        pending = Promise.resolve(admin.call("POST", `/api/events/${event.id}/status`, { status: "preparation", reason: "" }));
        // The event's change waits for the lead...
        for (let tries = 0; tries < 100; tries++) {
          const [{ waiting }] = await held`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
          if (waiting) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        // ...without holding the event, which the lead's change can still take.
        await held`select id from events where id = ${event.id} for update nowait`;
      });
      expect((await pending!).status).toBe(200);
      expect((await admin.send<Lead>("GET", `/api/leads/${lead.id}`)).status).toBe("closed");
    } finally {
      await other.end();
    }
  });
});

describe("events without a lead", () => {
  it("starts a new event from the New event form as Confirmed with no lead", async () => {
    const event = await sam.send<FlowEvent>("POST", "/api/events", { title: "Walk-in tasting", date: "2027-04-02", startTime: "18:00" }, 201);
    expect(event).toMatchObject({ status: "preparation", lead: null });
    const [row] = await db.select().from(schema.events).where(eq(schema.events.id, event.id));
    expect(row.leadId).toBeNull();
    expect(await db.select().from(schema.leads)).toEqual([]);
    // Moving it changes no lead.
    await admin.send<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "pending", reason: "" });
    expect(await db.select().from(schema.leads)).toEqual([]);
  });
});

describe("the Events list", () => {
  it("shows Pending, Confirmed and Finished events, a Canceled one only when the status filter names it, and no lead before Closing", async () => {
    const make = async (title: string, status: string) => {
      const event = await sam.send<FlowEvent>("POST", "/api/events", { title, date: "2027-04-02", startTime: "18:00" }, 201);
      if (status !== "preparation") await admin.send("POST", `/api/events/${event.id}/status`, { status, reason: "" });
      return event.id;
    };
    const pending = await make("Pending supper", "pending");
    const preparation = await make("Confirmed lunch", "preparation");
    const finished = await make("Finished brunch", "finished");
    const canceled = await make("Canceled picnic", "canceled");
    await move(await newLead(), "negotiation");
    const ids = async (query: string) => (await admin.send<FlowEvent[]>("GET", `/api/events?heading=events${query}`)).map((event) => event.id).sort();
    expect(await ids("")).toEqual([pending, preparation, finished].sort());
    expect(await ids("&status=pending,preparation,finished")).toEqual([pending, preparation, finished].sort());
    expect(await ids("&status=canceled")).toEqual([canceled]);
    expect(await ids("&status=pending,canceled")).toEqual([pending, canceled].sort());
  });
});

describe("an event's lead, for a viewer who may not see a lead's contact details", () => {
  it("comes with who inquired and the status, no email or phone, and fits the event's contract", async () => {
    const lead = await newLead({ phone: "2025550100" });
    await move(lead, "closing");
    const [event] = await eventsOf(lead.id);
    const marketing = as("c8970000-0000-4000-8000-000000000003", "marketing");
    const seen = await marketing.send<FlowEvent>("GET", `/api/events/${event.id}`);
    expect(seen.lead).toMatchObject({ id: lead.id, contactName: "Jordan Example", status: "closing", email: null, phone: null });
    expect(eventSchema.safeParse(seen).error?.issues ?? []).toEqual([]);
    expect((await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).lead).toMatchObject({ email: "jordan@example.test", phone: "2025550100" });
  });
});
