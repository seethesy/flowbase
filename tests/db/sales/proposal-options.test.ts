import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import { rich } from "../../../shared/document-template";
import type { Lead } from "../../../shared/leads";
import { optionLinesOf, type AppliedOption, type OptionLines, type ProposalOptionEditor, type ProposalOptions } from "../../../shared/proposal-options";
import { DOCX_TYPE, PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { StructuredContext } from "../../../shared/structured-document";

// A proposal's options (/api/proposals/:id/options): copies that change nothing
// until one is applied, which makes one new version. Invented people and prices.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
// What someone else does while a PDF is drawn.
let whileDrawing = async () => {};
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null),
    put: async (key: string, value: ArrayBuffer) => { stored.set(key, value.byteLength); await whileDrawing(); },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) stored.delete(key); },
  },
};
const people = {
  admin: "f5220000-0000-4000-8000-000000000001",
  sam: "f5220000-0000-4000-8000-000000000002",
  sue: "f5220000-0000-4000-8000-000000000003",
  kit: "f5220000-0000-4000-8000-000000000004",
};
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
type Person = ReturnType<typeof signedInAs>;
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");
const kit = signedInAs(people.kit, "kitchen_lead");

const tables = sql`truncate table event_drinks, drink_packages, event_inventory_links, recipes, inventory_rental_details, master_inventory_items, proposal_edit_locks, proposal_options, contracts, beos, proposal_versions, proposal_stage_history, proposals, document_template_versions, document_templates, notes_docs, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, attachments, deletions, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  whileDrawing = async () => {};
  await db.execute(tables);
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@options.example", name: "Ada Admin", role: "admin", status: "active", mobile: "555-0100" },
    { id: people.sam, email: "sam@options.example", name: "Sam Sample", role: "salesperson", status: "active", mobile: "555-0101" },
    { id: people.sue, email: "sue@options.example", name: "Sue Sample", role: "salesperson", status: "active", mobile: "555-0102" },
    { id: people.kit, email: "kit@options.example", name: "Kit Kitchen", role: "kitchen_lead", status: "active", mobile: "555-0103" },
  ]).onConflictDoNothing({ target: schema.users.id });
});
afterEach(() => { setPolicyMatrix(null); });
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

const files = { docx: { fileName: "Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
async function saveVersion(as: Person, proposalId: string, document?: StructuredContext["document"]) {
  const ticket = await as<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, document ? { ...files, document } : { pdf: files.pdf }, 201);
  for (const upload of ticket.uploads)
    stored.set(decodeURIComponent(new URL(upload.url).pathname.replace("/storage/v1/s3/files/", "")), files[upload.name].size);
  return as<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
}
// Sam's lead and its proposal for 100 guests: $30 a guest, candles for $100 and a
// 10% service charge, $3,410 in all.
async function salesLead() {
  const juniper = await sam<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  const [lead] = await db.insert(schema.leads).values({
    channel: "app", status: "pitching", name: "Juniper contact", eventName: "Harbor supper", eventDate: "2027-02-06", guestCount: 100,
    clientId: juniper.id, assignedSalespersonId: people.sam, receivedAt: new Date("2026-10-01T12:00:00Z"),
  }).returning();
  const proposal = await sam<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Harbor supper", start: { from: "scratch" } }, 201);
  return { lead, proposal };
}
async function pricedProposal() {
  const { lead, proposal } = await salesLead();
  const fresh = await sam<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
  const document: StructuredContext["document"] = {
    ...fresh.document,
    values: fresh.values,
    adjustments: [{ id: "service", label: "Service charge", type: "fee", mode: "percent", amount: 10, appliesTo: "all" }],
    catering: { perGuestCents: 3_000, menuItems: [], customItems: [] },
    customSections: [{ id: "decor", title: "Decor", content: rich.doc(rich.p("Set up by noon.")), lines: [{ id: "candles", name: "Candles", amountCents: 10_000 }] }],
  };
  const saved = await saveVersion(sam, proposal.id, document);
  expect(saved).toMatchObject({ currentVersion: 1, totalCents: 341_000 });
  return { lead, id: proposal.id, document, versionId: saved.versions[0].id };
}
const view = (as: Person, id: string, option?: string) => as<ProposalOptions>("GET", `/api/proposals/${id}/options${option ? `?option=${option}` : ""}`);
const create = async (id: string, name: string, from?: string) => {
  const made = await sam<ProposalOptions>("POST", `/api/proposals/${id}/options`, { name, from }, 201);
  return made.options.find((one) => one.id === made.comparison?.optionId)!;
};
const linesOf = async (id: string, optionId: string): Promise<OptionLines> =>
  optionLinesOf((await sam<ProposalOptionEditor>("GET", `/api/proposals/${id}/options/${optionId}`)).document, []);
const save = (id: string, option: { id: string; revision: number }, lines: OptionLines, guestCount: number | null = 100, status = 200) =>
  sam<ProposalOptions>("PUT", `/api/proposals/${id}/options/${option.id}`, { lines, guestCount, revision: option.revision }, status);
// "Garden stations": $34 a guest, $3,850 in all.
async function stations(id: string) {
  const option = await create(id, "Garden stations");
  const lines = await linesOf(id, option.id);
  const saved = await save(id, option, { ...lines, catering: { ...lines.catering, perGuestCents: 3_400 } });
  return saved.options.find((one) => one.id === option.id)!;
}
const apply = (as: Person, id: string, option: { id: string; revision: number }, versionId: string, status = 200) =>
  as<AppliedOption>("POST", `/api/proposals/${id}/options/${option.id}/apply`, { revision: option.revision, versionId }, status);
const message = (body: unknown) => (body as { error: { code: string; message: string } }).error;
const versionsOf = (id: string) => db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, id)).orderBy(asc(schema.proposalVersions.number));
// The lead gets an event, as a move to Closing gives it one.
async function giveEvent(lead: { id: string; clientId: string | null }) {
  const event = await sam<FlowEvent>("POST", "/api/events", { title: "Harbor supper", date: "2027-02-06", startTime: "18:00", guestCount: 100, clientId: lead.clientId }, 201);
  await db.update(schema.events).set({ leadId: lead.id }).where(eq(schema.events.id, event.id));
  return event;
}

describe("a proposal's options", () => {
  it("start as a copy of the current version, or of another option, and are compared with that version", async () => {
    const { id, versionId } = await pricedProposal();
    expect(await view(sam, id)).toMatchObject({
      closed: null, applyRefusal: null, nextVersion: 2, options: [], comparison: null,
      lead: { name: "Harbor supper", guestCount: 100 }, current: { versionId, number: 1, guestCount: 100, totalCents: 341_000, perGuestCents: 3_410 },
    });
    const copy = await create(id, "Garden stations");
    expect(copy).toMatchObject({ guestCount: 100, totalCents: 341_000, changeCents: 0, applied: null });
    const edited = await stations(id);
    const second = await create(id, "Lighter bar", edited.id);
    const page = await view(sam, id, second.id);
    expect(page.options.map((one) => [one.name, one.totalCents, one.changeCents, one.perGuestCents])).toEqual([
      ["Garden stations", 341_000, 0, 3_410], ["Garden stations", 385_000, 44_000, 3_850], ["Lighter bar", 385_000, 44_000, 3_850],
    ]);
    expect(page.comparison).toMatchObject({ optionId: second.id, subtotal: { changeCents: 40_000 }, total: { current: 341_000, option: 385_000, changeCents: 44_000 } });
    // One that isn't there compares the first.
    expect((await view(sam, id, crypto.randomUUID())).comparison?.optionId).toBe(copy.id);
  });

  it("leave the proposal, its versions, its documents and every sales figure as they were, whatever is done to them", async () => {
    const { id, lead } = await pricedProposal();
    const everything = async () => ({
      proposal: await db.select().from(schema.proposals),
      versions: await versionsOf(id),
      attachments: await db.select().from(schema.attachments),
      lead: await db.select().from(schema.leads),
      others: [(await db.select().from(schema.events)).length, (await db.select().from(schema.beos)).length, (await db.select().from(schema.eventInventoryLinks)).length],
      pages: await Promise.all([
        "/api/sales", "/api/sales/reports", "/api/sales/overview", "/api/proposals/files", `/api/proposals?leadId=${lead.id}`, `/api/proposals/copy-choices?leadId=${lead.id}`,
      ].map((path) => sam("GET", path))),
      files: [...stored.keys()],
    });
    const before = await everything();
    const option = await stations(id);
    await sam("PUT", `/api/proposals/${id}/options/${option.id}/name`, { name: "Stations" });
    const copy = await create(id, "Stations again", option.id);
    await sam("DELETE", `/api/proposals/${id}/options/${copy.id}`);
    expect(await everything()).toEqual(before);
    expect((await view(sam, id)).options.map((one) => one.name)).toEqual(["Stations"]);
    // Undo.
    await sam("POST", `/api/proposals/${id}/options/${copy.id}/restore`);
    expect((await view(sam, id)).options.map((one) => one.name)).toEqual(["Stations", "Stations again"]);
    const history = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "proposal_option")).orderBy(asc(schema.auditLog.createdAt));
    expect(history.map((row) => [row.entityId, row.action, row.createdBy])).toEqual([
      [option.id, "create", people.sam], [option.id, "update", people.sam], [option.id, "update", people.sam],
      [copy.id, "create", people.sam], [copy.id, "archive", people.sam], [copy.id, "restore", people.sam],
    ]);
    expect(history[1].changes).toMatchObject({ totalCents: { before: 341_000, after: 385_000 } });
    expect(history[2].changes).toEqual({ name: { before: "Garden stations", after: "Stations" } });
  });

  it("are compared with a newer version as soon as there is one", async () => {
    const { id, document } = await pricedProposal();
    const option = await stations(id);
    await saveVersion(sam, id, { ...document, catering: { ...document.catering, perGuestCents: 3_500 } });
    expect(await view(sam, id, option.id)).toMatchObject({
      nextVersion: 3, current: { number: 2, totalCents: 396_000 }, options: [{ totalCents: 385_000, changeCents: -11_000 }],
      comparison: { total: { current: 396_000, option: 385_000, changeCents: -11_000 } },
    });
  });

  it("keep one person's change when another saves over what they opened", async () => {
    const { id } = await pricedProposal();
    const option = await create(id, "Garden stations");
    const lines = await linesOf(id, option.id);
    await save(id, option, { ...lines, catering: { ...lines.catering, perGuestCents: 3_400 } });
    expect(message(await save(id, option, { ...lines, catering: { ...lines.catering, perGuestCents: 1_000 } }, 100, 409))).toMatchObject({ code: "STALE" });
    expect((await view(sam, id)).options).toMatchObject([{ revision: 2, totalCents: 385_000 }]);
    // Renaming it meanwhile isn't a change of its lines.
    await sam("PUT", `/api/proposals/${id}/options/${option.id}/name`, { name: "Stations" });
    await save(id, { id: option.id, revision: 2 }, lines, 80);
    expect((await view(sam, id)).options).toMatchObject([{ name: "Stations", revision: 3, guestCount: 80, totalCents: 275_000 }]);
  });

  it("refuse what a version would refuse", async () => {
    const { id } = await pricedProposal();
    const option = await create(id, "Garden stations");
    const lines = await linesOf(id, option.id);
    const rental = { id: "r1", itemId: crypto.randomUUID(), item: "Lamp", details: "", category: "", unitPriceCents: 100, quantity: 1, source: "manual" as const, generatedQuantity: null, associatedFrom: [] };
    expect(message(await save(id, option, { ...lines, rentals: [rental] }, 100, 400)).message).toContain("current rental items");
    const pack = { id: crypto.randomUUID(), name: "Buffet", clientDescription: "", mode: "flat" as const, priceCents: 1, menuItems: [{ recipeId: crypto.randomUUID(), name: "Dish" }] };
    expect(message(await save(id, option, { ...lines, catering: { ...lines.catering, packages: [pack] } }, 100, 400)).message).toContain("current food packages");
  });
});

describe("applying an option", () => {
  it("makes one new version from its lines, sends nothing and keeps the option", async () => {
    const { id, lead, versionId } = await pricedProposal();
    await db.update(schema.proposals).set({ sentAt: new Date("2026-12-01T12:00:00Z"), sentMethod: "email" }).where(eq(schema.proposals.id, id));
    const option = await stations(id);
    const [first] = await versionsOf(id);
    const applied = await apply(sam, id, option, versionId);
    expect(applied).toMatchObject({ number: 2, created: true });
    const [before, made, ...more] = await versionsOf(id);
    expect(before).toEqual(first);
    expect(more).toEqual([]);
    expect(made).toMatchObject({ id: applied.versionId, status: "ready", sentAt: null, sentMethod: null, docx: null, pdf: { contentType: PDF_TYPE }, pricing: { subtotalCents: 350_000, totalCents: 385_000 } });
    expect(made.document).toMatchObject({ catering: { perGuestCents: 3_400 }, customSections: [{ id: "decor", lines: [{ name: "Candles" }] }], values: { guestCount: "100" } });
    expect(stored.get(made.pdf!.key)).toBe(made.pdf!.size);
    expect(await sam<ProposalDetail>("GET", `/api/proposals/${id}`)).toMatchObject({ currentVersion: 2, totalCents: 385_000, sentAt: null, sentMethod: null });
    expect(await db.select().from(schema.clientEmails).where(eq(schema.clientEmails.leadId, lead.id))).toEqual([]);
    expect(await view(sam, id)).toMatchObject({
      current: { versionId: applied.versionId, number: 2 }, options: [{ changeCents: 0, applied: { versionId: applied.versionId, number: 2, unchanged: true } }],
    });
  });

  it("makes no second version of the same unchanged option, pressed twice or by two people at once", async () => {
    const { id, versionId } = await pricedProposal();
    const option = await stations(id);
    const both = await Promise.all([apply(sam, id, option, versionId), apply(admin, id, option, versionId)]);
    expect(both.map((one) => one.number)).toEqual([2, 2]);
    expect(both.filter((one) => one.created)).toHaveLength(1);
    expect(await apply(sam, id, option, versionId)).toEqual({ ...both[0], created: false });
    expect(await versionsOf(id)).toHaveLength(2);
    // The PDF the second press drew is no version's.
    expect([...stored.keys()].filter((key) => key.endsWith(".pdf"))).toHaveLength(2);
    // A save that changes nothing leaves it applied; a change makes it a new one.
    const lines = await linesOf(id, option.id);
    const same = await save(id, option, lines);
    expect(same.options[0].applied).toMatchObject({ number: 2, unchanged: true });
    const changed = await save(id, option, { ...lines, customSections: [] });
    expect(changed.options[0]).toMatchObject({ revision: option.revision + 1, applied: { number: 2, unchanged: false } });
    expect(await apply(sam, id, changed.options[0], changed.current!.versionId)).toMatchObject({ number: 3, created: true });
  });

  it("asks again when the option or the proposal changed since the totals were shown", async () => {
    const { id, versionId, document } = await pricedProposal();
    const option = await stations(id);
    expect(message(await apply(sam, id, { id: option.id, revision: 1 }, versionId, 409))).toMatchObject({ code: "STALE" });
    await saveVersion(sam, id, document);
    expect(message(await apply(sam, id, option, versionId, 409))).toMatchObject({ code: "STALE", message: expect.stringContaining("newer version") });
    expect(await versionsOf(id)).toHaveLength(2);
    // Nothing of the refused ones is left in the file store.
    expect(stored.size).toBe(4);
  });

  it("takes the option's guest count to the lead, which the version's count comes from", async () => {
    const { id, lead, versionId } = await pricedProposal();
    const option = await create(id, "Smaller");
    const smaller = (await save(id, option, await linesOf(id, option.id), 80)).options[0];
    await apply(sam, id, smaller, versionId);
    expect((await sam<Lead>("GET", `/api/leads/${lead.id}`)).guestCount).toBe(80);
    expect(await sam<StructuredContext>("GET", `/api/proposals/${id}/structured`)).toMatchObject({ guestCount: 80, document: { values: { guestCount: "80" } } });
    expect((await sam<ProposalDetail>("GET", `/api/proposals/${id}`)).totalCents).toBe(smaller.totalCents);
  });

  it("asks again when the lead's guest count changed while the version was drawn, and keeps the new count", async () => {
    const { id, lead, versionId } = await pricedProposal();
    const option = await create(id, "As many as the lead");
    const following = (await save(id, option, await linesOf(id, option.id), null)).options[0];
    const files = stored.size;
    whileDrawing = async () => { await db.update(schema.leads).set({ guestCount: 120 }).where(eq(schema.leads.id, lead.id)); };
    expect(message(await apply(sam, id, following, versionId, 409)).message).toContain("guest count changed");
    expect((await sam<Lead>("GET", `/api/leads/${lead.id}`)).guestCount).toBe(120);
    expect(await versionsOf(id)).toHaveLength(1);
    expect(stored.size).toBe(files);
  });

  it("is refused for a Lost lead, with the reason, and leaves everything as it was", async () => {
    const { id, lead, versionId } = await pricedProposal();
    const option = await stations(id);
    await db.update(schema.leads).set({ status: "lost" }).where(eq(schema.leads.id, lead.id));
    expect(await view(sam, id)).toMatchObject({ closed: null, applyRefusal: expect.stringContaining("Lost") });
    expect(message(await apply(sam, id, option, versionId, 409)).message).toContain("Lost");
    expect(await versionsOf(id)).toHaveLength(1);
  });
});

describe("who and what has options", () => {
  const writes = (as: Person, id: string, option: { id: string; revision: number }, lines: OptionLines, versionId: string, status: number) => Promise.all([
    as("POST", `/api/proposals/${id}/options`, { name: "Another" }, status),
    as("PUT", `/api/proposals/${id}/options/${option.id}`, { lines, guestCount: 100, revision: option.revision }, status),
    as("PUT", `/api/proposals/${id}/options/${option.id}/name`, { name: "Another" }, status),
    as("DELETE", `/api/proposals/${id}/options/${option.id}`, undefined, status),
    as("POST", `/api/proposals/${id}/options/${option.id}/apply`, { revision: option.revision, versionId }, status),
  ]);

  it("is closed to a role that can't edit the proposal, and to another person's lead", async () => {
    const { id, versionId } = await pricedProposal();
    const option = await stations(id);
    const lines = await linesOf(id, option.id);
    await writes(kit, id, option, lines, versionId, 403);
    await writes(sue, id, option, lines, versionId, 404);
    await sue("GET", `/api/proposals/${id}/options`, undefined, 404);
    // Read only: the page opens, nothing changes.
    setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, proposals: "read" } });
    await writes(sam, id, option, lines, versionId, 403);
    expect((await view(sam, id)).options).toMatchObject([{ name: "Garden stations", totalCents: 385_000, applied: null }]);
    expect(await versionsOf(id)).toHaveLength(1);
  });

  it("refuses a proposal whose lead has an event, and leaves the event alone", async () => {
    const { id, lead, versionId } = await pricedProposal();
    const option = await stations(id);
    const lines = await linesOf(id, option.id);
    const event = await giveEvent(lead);
    const before = await sam<FlowEvent>("GET", `/api/events/${event.id}`);
    const answers = await writes(sam, id, option, lines, versionId, 409);
    for (const answer of answers) expect(message(answer).message).toContain("has an event");
    expect((await view(sam, id)).closed).toContain("has an event");
    expect(await sam<FlowEvent>("GET", `/api/events/${event.id}`)).toEqual(before);
    // Once the event is Canceled it is the lead's proposal again.
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, event.id));
    expect((await view(sam, id)).closed).toBeNull();
  });

  it("refuses an uploaded file, and one with no version", async () => {
    const { proposal } = await salesLead();
    const refusal = () => sam("POST", `/api/proposals/${proposal.id}/options`, { name: "Garden stations" }, 409).then((answer) => message(answer).message);
    expect(await refusal()).toContain("priced lines");
    await saveVersion(sam, proposal.id);
    expect(await refusal()).toContain("priced lines");
    expect(await view(sam, proposal.id)).toMatchObject({ current: null, options: [], comparison: null, closed: expect.stringContaining("priced lines") });
  });

  it("goes with its proposal when that is deleted permanently, and comes back when it is restored", async () => {
    const { id } = await pricedProposal();
    await stations(id);
    await sam("DELETE", `/api/proposals/${id}`);
    await sam("GET", `/api/proposals/${id}/options`, undefined, 404);
    await admin("POST", "/api/deletions/proposal/restore", { ids: [id] });
    expect((await view(sam, id)).options).toHaveLength(1);
    await sam("DELETE", `/api/proposals/${id}`);
    expect(await admin("POST", "/api/deletions/proposal/purge", { ids: [id] })).toEqual({ purged: [id], skipped: [] });
    expect(await db.select().from(schema.proposalOptions)).toEqual([]);
  });

  it("goes with its lead when that is deleted permanently", async () => {
    const { id, lead, versionId } = await pricedProposal();
    await apply(sam, id, await stations(id), versionId);
    // One with a client record is kept.
    await db.update(schema.leads).set({ clientId: null }).where(eq(schema.leads.id, lead.id));
    await admin("POST", "/api/deletions/lead", { ids: [lead.id] });
    expect(await admin("POST", "/api/deletions/lead/purge", { ids: [lead.id] })).toEqual({ purged: [lead.id], skipped: [] });
    expect(await db.select().from(schema.proposalOptions)).toEqual([]);
  });
});
