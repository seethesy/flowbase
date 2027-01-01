import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import { beoOptional } from "../../../shared/beo-document";
import { withBeoTemplate } from "../../../shared/beo-template-switch";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { BeoTemplate, BeoTemplateChoices, DocumentTemplate, TemplateSummary } from "../../../shared/document-template";
import type { StructuredBeo } from "../../../shared/structured-beo";

// Which template a BEO has: a new one its event type's, an old one the one it had.
// Invented names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const people = { admin: "f1213000-0000-4000-8000-000000000001", manager: "f1213000-0000-4000-8000-000000000002", kitchen: "f1213000-0000-4000-8000-000000000003" };
const signedIn = (userId: string, role: Actor["role"]) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, { ASSETS: { fetch } });
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    if (response.status !== status) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedIn(people.admin, "admin");
const manager = signedIn(people.manager, "sales_manager");
const kitchen = signedIn(people.kitchen, "kitchen_staff");

const tables = sql`truncate table beo_changes, beo_run_of_show, beo_areas, beo_checklist_items, beos, document_template_versions, document_templates, audit_log, events, client_contacts, clients, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values((["admin", "sales_manager", "kitchen_staff"] as const).map((role, at) => (
    { id: Object.values(people)[at], email: `${role}@beo-templates.example`, name: `Synthetic ${role}`, role, status: "active" as const, mobile: `555-12${at}3` }))).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const program = ["Guests Seated", "Processional", "Ceremony", "Photos of the Couple", "Cocktail Hour", "Grand Entrance", "First Dance", "Toasts", "Dinner Served", "Parent Dances", "Cake Cutting", "Open Dancing", "Last Song", "Send-Off"];
async function eventOf(eventType: string) {
  const { id: clientId } = await admin.send<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  return admin.send<FlowEvent>("POST", "/api/events", { title: `Synthetic ${eventType}`, date: "2027-06-05", startTime: "17:00", endTime: "23:00", guestCount: 120, clientId, eventType }, 201);
}
const make = (event: FlowEvent, body?: unknown) => manager.send<BeoView>("POST", `/api/events/${event.id}/beo`, body, 201);
const open = (event: FlowEvent) => manager.send<StructuredBeo>("GET", `/api/events/${event.id}/beo/structured`);
const choices = (event: FlowEvent) => manager.send<BeoTemplateChoices>("GET", `/api/events/${event.id}/beo/templates`);
const templates = async () => {
  const list = (await admin.send<TemplateSummary[]>("GET", "/api/document-templates")).filter((one) => one.documentType === "beo");
  return { list, base: list.find((one) => one.isDefault)!, wedding: list.find((one) => one.name === "Wedding BEO")! };
};
const typeId = async (label: string) => (await db.select().from(schema.listValues).where(eq(schema.listValues.label, label)))[0].id;
const look = ({ context: { template, document } }: StructuredBeo) => ({ template: template.name, program: beoOptional(document)!.runOfShow.rows.map((row) => row.cue), rentals: beoOptional(document)!.rentalDivision.enabled });

describe("a new BEO", () => {
  it("of a wedding has the program and the Rental Division List; of another event neither", async () => {
    const wedding = await eventOf("Wedding"), gala = await eventOf("Corporate");
    await make(wedding);
    await make(gala);
    expect(look(await open(wedding))).toEqual({ template: "Wedding BEO", program, rentals: true });
    expect(look(await open(gala))).toEqual({ template: "Base default BEO", program: [], rentals: false });
    const { base, wedding: template } = await templates();
    expect(await choices(wedding)).toEqual({ templates: [{ id: base.id, name: base.name }, { id: template.id, name: template.name }], startsFrom: template.id });
    expect((await choices(gala)).startsFrom).toBe(base.id);
  });

  it("has the template someone chose for it instead", async () => {
    const wedding = await eventOf("Wedding"), gala = await eventOf("Corporate");
    const { base, wedding: template } = await templates();
    await make(wedding, { templateId: base.id });
    await make(gala, { templateId: template.id });
    expect(look(await open(wedding))).toEqual({ template: "Base default BEO", program: [], rentals: false });
    expect(look(await open(gala))).toEqual({ template: "Wedding BEO", program, rentals: true });
    const other = await eventOf("Private");
    const { id: proposal } = (await admin.send<TemplateSummary[]>("GET", "/api/document-templates")).find((one) => one.documentType === "proposal")!;
    expect((await manager.call("POST", `/api/events/${other.id}/beo`, { templateId: proposal })).status).toBe(404);
    expect(await db.select().from(schema.beos).where(eq(schema.beos.eventId, other.id))).toEqual([]);
  });
});

describe("a BEO that exists", () => {
  it("of a wedding, from before it could have a template of its own, stays on the default without a program", async () => {
    const wedding = await eventOf("Wedding");
    await db.insert(schema.beos).values({ eventId: wedding.id });
    expect(look(await open(wedding))).toEqual({ template: "Base default BEO", program: [], rentals: false });
  });

  it("is changed to another template with its Save, logged and kept from then on", async () => {
    const gala = await eventOf("Corporate");
    await make(gala);
    const opened = await open(gala);
    const { wedding } = await templates();
    const { template } = await manager.send<BeoTemplate>("GET", `/api/events/${gala.id}/beo/templates/${wedding.id}`);
    const { context } = opened;
    const { document } = withBeoTemplate({ template: context.template, document: context.document, values: context.values, title: context.eventTitle, guestCount: context.guestCount }, template);
    const saved = await manager.send<StructuredBeo>("POST", `/api/events/${gala.id}/beo/structured/save`, { revision: opened.revision, document });
    expect(look(saved)).toEqual({ template: "Wedding BEO", program, rentals: true });
    expect(look(await open(gala))).toEqual(look(saved));
    const view = await manager.send<BeoView>("GET", `/api/events/${gala.id}/beo`);
    expect(view.changes.map((change) => [change.fieldLabel, change.from, change.to])).toContainEqual(["Template", "Base default BEO", "Wedding BEO"]);
    expect((await db.select().from(schema.beos).where(eq(schema.beos.eventId, gala.id)))[0].templateId).toBe(wedding.id);
  });
});

describe("the event types a template is for", () => {
  it("are set by an Admin, one template per type, for new BEOs only", async () => {
    const before = await eventOf("Corporate");
    await make(before);
    const { base, wedding } = await templates();
    const [corporate, weddings] = [await typeId("Corporate"), await typeId("Wedding")];
    expect(wedding.eventTypeIds).toEqual([weddings]);
    const list = await admin.send<TemplateSummary[]>("PUT", `/api/document-templates/${wedding.id}/event-types`, { eventTypeIds: [weddings, corporate] });
    expect(list.find((one) => one.id === wedding.id)!.eventTypeIds.sort()).toEqual([corporate, weddings].sort());
    const after = await eventOf("Corporate");
    await make(after);
    expect(look(await open(after)).template).toBe("Wedding BEO");
    expect(look(await open(before))).toEqual({ template: "Base default BEO", program: [], rentals: false });

    // Another template takes a type over; one with none goes back to the default.
    const copy = await admin.send<DocumentTemplate>("POST", "/api/document-templates", { name: "Garden BEO", documentType: "beo", copyFrom: base.id }, 201);
    expect((await admin.call("PUT", `/api/document-templates/${copy.id}/event-types`, { eventTypeIds: [weddings] })).status).toBe(409);
    await admin.send("POST", `/api/document-templates/${copy.id}/publish`, {});
    const taken = await admin.send<TemplateSummary[]>("PUT", `/api/document-templates/${copy.id}/event-types`, { eventTypeIds: [weddings] });
    expect(Object.fromEntries(taken.filter((one) => one.documentType === "beo").map((one) => [one.name, one.eventTypeIds]))).toEqual({ "Base default BEO": [], "Garden BEO": [weddings], "Wedding BEO": [corporate] });
    expect((await choices(await eventOf("Wedding"))).startsFrom).toBe(copy.id);
    await admin.send("PUT", `/api/document-templates/${copy.id}/event-types`, { eventTypeIds: [] });
    expect((await choices(await eventOf("Wedding"))).startsFrom).toBe(base.id);
  });

  it("aren't for anyone else to set, and neither is a BEO's template for someone who can't edit it", async () => {
    const wedding = await eventOf("Wedding");
    await make(wedding);
    const { wedding: template } = await templates();
    expect((await manager.call("PUT", `/api/document-templates/${template.id}/event-types`, { eventTypeIds: [] })).status).toBe(403);
    expect((await kitchen.call("GET", `/api/events/${wedding.id}/beo/templates`)).status).toBe(403);
    expect((await kitchen.call("GET", `/api/events/${wedding.id}/beo/templates/${template.id}`)).status).toBe(403);
    expect((await admin.call("PUT", `/api/document-templates/${template.id}/event-types`, { eventTypeIds: [people.admin] })).status).toBe(404);
  });
});
