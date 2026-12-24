import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { pictureUrls } from "../../../worker/attachments/records";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import { DOCX_TYPE, PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import { baseProposalContent, rich, type DocumentTemplate, type TemplateSummary } from "../../../shared/document-template";
import type { StructuredContext } from "../../../shared/structured-document";

// Templates (their versions and the default per type) and
// a structured proposal generated from the default template and saved as a
// new version with its files and document), through the real API and database.
// Picture links only for files on records the viewer can open.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null) },
};
const people = {
  admin: "f5150000-0000-4000-8000-000000000001",
  sam: "f5150000-0000-4000-8000-000000000002",
  kit: "f5150000-0000-4000-8000-000000000003",
  sue: "f5150000-0000-4000-8000-000000000004",
};
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const kit = signedInAs(people.kit, "kitchen_staff");
const sue = signedInAs(people.sue, "salesperson");

const tables = sql`truncate table marketing_orders, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_edit_locks, proposal_versions, proposal_stage_history, proposals, document_template_versions, document_templates, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, attachments, ingest_receipts, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const templates = () => admin.send<TemplateSummary[]>("GET", "/api/document-templates");
const defaultProposal = async () => {
  const found = (await templates()).find((one) => one.documentType === "proposal" && one.isDefault)!;
  return admin.send<DocumentTemplate>("GET", `/api/document-templates/${found.id}`);
};

describe("document templates", () => {
  it("seeds the base default proposal, BEO and invoice, blocks in order, the proposal's house layout live", async () => {
    const list = await templates();
    expect(list.filter((one) => one.isDefault).map((one) => one.documentType).sort()).toEqual(["beo", "invoice", "proposal"]);
    const base = await defaultProposal();
    expect(base.name).toBe("Base default proposal");
    expect(base.liveVersion?.number).toBe(1);
    expect(base.unpublished).toBe(false);
    expect(base.draft.blocks.map((block) => block.kind === "priced" ? `priced:${block.section}` : block.kind === "locked" ? `locked:${block.name}` : block.kind)).toEqual([
      "locked:Header", "fields", "page_break", "locked:About Our Company", "team", "page_break",
      "priced:catering_quote", "priced:drinks", "page_break", "priced:staffing", "priced:rentals",
      "custom", "photos", "page_break", "breakdown", "page_break", "locked:Contract",
    ]);
    expect(base.draft.style.menuLayout).toBe("centred");
    expect(base.draft.blocks.find((block) => block.id === "contract")).toMatchObject({ signatureLines: true });
    // Reading again seeds nothing more.
    expect((await templates()).length).toBe(list.length);
  });

  it("publishes an edited draft as the next live version and keeps the previous one", async () => {
    const base = await defaultProposal();
    const blocks = [...base.draft.blocks, { id: "guests-note", kind: "locked", name: "Guests note", content: rich.doc(rich.p("For {guestCount} guests")) }];
    const saved = await admin.send<DocumentTemplate>("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, blocks }, updatedAt: base.updatedAt });
    expect(saved.unpublished).toBe(true);
    expect(saved.liveVersion?.number).toBe(1);
    const published = await admin.send<DocumentTemplate>("POST", `/api/document-templates/${base.id}/publish`, {});
    expect(published.liveVersion?.number).toBe(2);
    expect(published.unpublished).toBe(false);
    expect(published.versions.map((version) => version.number)).toEqual([2, 1]);
  });

  it("refuses a stale draft save", async () => {
    const base = await defaultProposal();
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: "Renamed", content: base.draft, updatedAt: base.updatedAt });
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: "Again", content: base.draft, updatedAt: base.updatedAt }, 409);
  });

  it("keeps company templates to the Admin; a salesperson reaches only their own", async () => {
    const base = await defaultProposal();
    // Sam writes proposals: their list holds only their own templates, and a
    // company template isn't theirs to open or change.
    for (const [method, path, body, status] of [
      ["GET", "/api/document-templates", undefined, 200],
      ["GET", `/api/document-templates/${base.id}`, undefined, 404],
      ["POST", "/api/document-templates", { name: "Mine", documentType: "proposal" }, 403],
      ["PUT", `/api/document-templates/${base.id}`, { name: "Mine", content: base.draft }, 404],
      ["POST", `/api/document-templates/${base.id}/publish`, {}, 404],
      ["POST", `/api/document-templates/${base.id}/default`, {}, 403],
      ["POST", `/api/document-templates/${base.id}/promote`, {}, 403],
    ] as const) expect((await sam.call(method, path, body)).status, `${method} ${path}`).toBe(status);
    // To make a copy from, the published company proposal templates only.
    expect((await sam.send<TemplateSummary[]>("GET", "/api/document-templates")).map((one) => [one.name, one.owner])).toEqual([["Base default proposal", null]]);
    // Someone who doesn't write proposals gets nothing.
    for (const [method, path, body] of [
      ["GET", "/api/document-templates", undefined],
      ["GET", `/api/document-templates/${base.id}`, undefined],
      ["POST", `/api/document-templates/${base.id}/copy`, { name: "Mine" }],
      ["POST", `/api/document-templates/${base.id}/publish`, {}],
    ] as const) expect((await kit.call(method, path, body)).status, `${method} ${path}`).toBe(403);
  });

  it("keeps exactly one default per document type", async () => {
    const base = await defaultProposal();
    const second = await admin.send<DocumentTemplate>("POST", "/api/document-templates", { name: "Second proposal", documentType: "proposal", copyFrom: base.id }, 201);
    expect(second.isDefault).toBe(false);
    // Not published yet: it can't be the default.
    await admin.send("POST", `/api/document-templates/${second.id}/default`, {}, 409);
    await admin.send("POST", `/api/document-templates/${second.id}/publish`, {});
    const made = await admin.send<DocumentTemplate>("POST", `/api/document-templates/${second.id}/default`, {});
    expect(made.isDefault).toBe(true);
    const list = await templates();
    expect(list.filter((one) => one.documentType === "proposal" && one.isDefault).map((one) => one.id)).toEqual([second.id]);
    expect(list.find((one) => one.documentType === "beo")?.isDefault).toBe(true);
  });

  it("rejects an unknown block kind, priced section and field token", async () => {
    const base = await defaultProposal();
    const save = (blocks: unknown[]) => admin.call("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, blocks } });
    for (const blocks of [
      [{ id: "x", kind: "poster" }],
      [{ id: "x", kind: "priced", section: "desserts", heading: "DESSERTS" }],
      [{ id: "x", kind: "locked", name: "Bad", content: rich.doc(rich.p("For {shoeSize}")) }],
    ]) {
      const response = await save(blocks);
      expect(response.status).toBe(400);
    }
    const token = await (await save([{ id: "x", kind: "locked", name: "Bad", content: rich.doc(rich.p("For {shoeSize}")) }])).text();
    expect(token).toContain("Unknown field {shoeSize}");
  });
});

// --- Structured proposals from the default template ----------------------------

const newEvent = async () => {
  const juniper = await sam.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] }, 201);
  return sam.send<FlowEvent>("POST", "/api/events", { title: "Winter gala", date: "2026-12-05", startTime: "19:00", endTime: "23:00", guestCount: 45, clientId: juniper.id }, 201);
};
const newProposal = async (event: FlowEvent) => {
  await leadOfEvent(db, event.id);
  return sam.send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
};

const files = { docx: { fileName: "Winter gala - Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Winter gala - Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
const saveVersion = async (proposalId: string, document: StructuredContext["document"]) => {
  const ticket = await sam.send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, { ...files, document }, 201);
  for (const upload of ticket.uploads)
    stored.set(decodeURIComponent(new URL(upload.url).pathname.replace("/storage/v1/s3/files/", "")), files[upload.name].size);
  return sam.send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
};

describe("structured proposals", () => {
  it("New from template fills the fields from the event", async () => {
    await templates();
    const proposal = await newProposal(await newEvent());
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(fresh.versionId).toBeNull();
    expect(fresh.values).toMatchObject({ guestCount: "45", date: "December 5, 2026", startTime: "7:00 PM", endTime: "11:00 PM" });
    expect(fresh.template.name).toBe("Base default proposal");
    expect(fresh.document.templateVersion).toBe(1);
  });

  it("saves as a new version with its files, keeps the earlier one and reports the template version", async () => {
    await templates();
    const proposal = await newProposal(await newEvent());
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    const first = await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, customSections: [
      { id: "trio", title: "String trio", content: rich.doc(rich.p("A trio plays during dinner.")), lines: [{ id: "l1", name: "String trio", amountCents: 120_000 }] },
    ] });
    const v1 = first.versions.find((version) => version.current)!;
    expect(v1).toMatchObject({ structured: true, templateVersion: 1 });
    expect(v1.docx).not.toBeNull();
    expect(v1.pdf).not.toBeNull();

    // The custom section is stored as saved.
    const reopened = await sam.send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(reopened.versionNumber).toBe(v1.number);
    expect(reopened.document.customSections).toEqual([
      { id: "trio", title: "String trio", content: rich.doc(rich.p("A trio plays during dinner.")), lines: [{ id: "l1", name: "String trio", amountCents: 120_000 }] },
    ]);

    // The template moves on to v2; the saved version still reports v1.
    const base = await defaultProposal();
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, blocks: base.draft.blocks.slice(1) } });
    await admin.send("POST", `/api/document-templates/${base.id}/publish`, {});
    const again = await sam.send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(again.template.number).toBe(1);
    expect(again.template.content.blocks[0].id).toBe("header");
    const used = (await admin.send<DocumentTemplate>("GET", `/api/document-templates/${base.id}`)).versions;
    expect(used.find((version) => version.number === 1)?.usedBy).toBe(1);

    // Version n+1; version n is unchanged.
    const second = await saveVersion(proposal.id, { ...reopened.document, schedule: [{ id: "s1", time: "7pm", description: "Doors" }] });
    const numbers = second.versions.map((version) => version.number);
    expect(numbers).toEqual([v1.number + 1, v1.number]);
    const [stored1] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.id, v1.id));
    expect(stored1.document?.schedule).toEqual([]);
    expect(second.versions[0].current).toBe(true);
  });

  it("refuses a document naming a template version that doesn't exist", async () => {
    await templates();
    const proposal = await newProposal(await newEvent());
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    const response = await sam.call("POST", `/api/proposals/${proposal.id}/versions`, { ...files, document: { ...fresh.document, templateVersion: 9 } });
    expect(response.status).toBe(400);
    // A structured version needs both files.
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/versions`, { docx: files.docx, document: fresh.document })).status).toBe(400);
  });

  it("refuses New from template to someone who can't upload versions", async () => {
    await templates();
    const proposal = await newProposal(await newEvent());
    expect((await kit.call("POST", `/api/proposals/${proposal.id}/structured/new`, {})).status).toBe(403);
    // A proposal with no structured version has nothing to open.
    expect((await sam.call("GET", `/api/proposals/${proposal.id}/structured`)).status).toBe(409);
  });
});

// --- Template access -------------------------------------------------------------

// A ready picture on a record, as the photo upload leaves it.
const picture = async (recordType: string, recordId: string, group = "") => {
  const [row] = await db.insert(schema.attachments).values({
    recordType, recordId, group, fileName: "synthetic.jpg", status: "ready",
    variants: [{ name: "display", key: `${recordType}/${recordId}/${crypto.randomUUID()}-display.jpg`, contentType: "image/jpeg", size: 1000 }],
  }).returning();
  return row.id;
};
const photosOf = (ids: string[]) => ids.map((attachmentId, index) => ({ id: `p${index}`, attachmentId, caption: "" }));

describe("picture links", () => {
  it("links only pictures on records the viewer can open; the proposal still loads", async () => {
    await templates();
    const event = await newEvent();
    const proposal = await newProposal(event);
    // Sue's event: Sam (Own events) can't open it, the Admin can.
    const suesClient = await sue.send<Client>("POST", "/api/clients", { name: "Synthetic Sue Co.", kind: "organization", contacts: [] }, 201);
    const suesEvent = await sue.send<FlowEvent>("POST", "/api/events", { title: "Sue's launch", date: "2026-12-06", startTime: "18:00", endTime: "21:00", guestCount: 20, clientId: suesClient.id }, 201);
    const own = await picture("event", event.id);
    const foreign = await picture("event", suesEvent.id);
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    await saveVersion(proposal.id, { ...fresh.document, values: fresh.values, photos: photosOf([own, foreign]) });

    const asSam = await sam.send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(asSam.document.photos.map((photo) => photo.attachmentId)).toEqual([own, foreign]);
    expect(Object.keys(asSam.pictures)).toEqual([own]);
    const asAdmin = await admin.send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(Object.keys(asAdmin.pictures).sort()).toEqual([own, foreign].sort());
  });

  it("keeps the template's logo for everyone who can open the document (template)", async () => {
    const base = await defaultProposal();
    const logo = await picture("document", base.id, "template");
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, style: { ...base.draft.style, logo: { attachmentId: logo, fileName: "logo.png" } } } });
    await admin.send("POST", `/api/document-templates/${base.id}/publish`, {});
    expect(Object.keys((await admin.send<DocumentTemplate>("GET", `/api/document-templates/${base.id}`)).pictures)).toEqual([logo]);
    const proposal = await newProposal(await newEvent());
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
    expect(Object.keys(fresh.pictures)).toEqual([logo]);
  });

  it("checks each parent record once, not each picture", async () => {
    const event = await newEvent();
    let queries = 0;
    const counting = postgres(url, { max: 1, debug: () => { queries += 1; } });
    try {
      const countingDb = drizzle(counting, { schema });
      const actor: Actor = { userId: people.sam, role: "salesperson", employmentType: "full_time" };
      const one = [await picture("event", event.id)];
      const many = [...one];
      for (let index = 0; index < 5; index += 1) many.push(await picture("event", event.id));
      const storageEnv = env as unknown as Parameters<typeof pictureUrls>[2];
      // The connection's own first-use queries (type lookup) aren't the picture check's.
      await counting`select 1`;
      queries = 0;
      expect(Object.keys(await pictureUrls(countingDb, actor, storageEnv, one))).toHaveLength(1);
      const forOne = queries;
      queries = 0;
      expect(Object.keys(await pictureUrls(countingDb, actor, storageEnv, many))).toHaveLength(6);
      expect(queries).toBe(forOne);
      // One load of the pictures and one check of their event.
      expect(forOne).toBe(2);
    } finally {
      await counting.end();
    }
  });
});

// --- Personal templates ----------------------------------------------------------

const copyOf = (who: typeof sam, id: string, name: string) => who.send<DocumentTemplate>("POST", `/api/document-templates/${id}/copy`, { name }, 201);
const logoStyle = async (base: DocumentTemplate, recordId: string) => {
  const logo = await picture("document", recordId, "template");
  return { ...base.draft.style, logo: { attachmentId: logo, fileName: "logo.png" } };
};

describe("personal proposal templates", () => {
  it("a salesperson copies the default, removes a block, edits locked text, publishes it and starts a proposal from it", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    expect(copy).toMatchObject({ owner: { id: people.sam }, styleFrom: { id: base.id, name: "Base default proposal" }, canEdit: true, isDefault: false });
    expect(copy.liveVersion).toBeNull();
    const blocks = copy.draft.blocks.filter((block) => block.id !== "photos").map((block) =>
      block.id === "about" && block.kind === "locked" ? { ...block, content: rich.doc(rich.p("Sam's own words for {clientName}.")) } : block);
    await sam.send("PUT", `/api/document-templates/${copy.id}`, { name: "Sam's proposal", content: { ...copy.draft, blocks }, updatedAt: copy.updatedAt });
    const published = await sam.send<DocumentTemplate>("POST", `/api/document-templates/${copy.id}/publish`, {});
    expect(published.liveVersion?.number).toBe(1);
    expect((await sam.send<TemplateSummary[]>("GET", "/api/document-templates")).filter((one) => one.owner).map((one) => one.id)).toEqual([copy.id]);

    const proposal = await newProposal(await newEvent());
    const choices = await sam.send<{ id: string; name: string; group: string }[]>("GET", `/api/proposals/${proposal.id}/structured/templates`);
    expect(choices.map((one) => [one.name, one.group])).toEqual([["Base default proposal", "default"], ["Sam's proposal", "mine"]]);
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, { templateId: copy.id });
    expect(fresh.template).toMatchObject({ templateId: copy.id, number: 1, name: "Sam's proposal" });
    expect(fresh.template.content.blocks.map((block) => block.id)).not.toContain("photos");
    const saved = await saveVersion(proposal.id, { ...fresh.document, values: fresh.values });
    expect(saved.versions.find((version) => version.current)).toMatchObject({ structured: true, templateVersion: 1 });
    // The copy's builder history and audit: created as a copy, then published.
    const audits = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, copy.id));
    expect(audits.map((row) => row.action).sort()).toEqual(["create", "update", "update"]);
    expect(JSON.stringify(audits.find((row) => row.action === "create")?.changes)).toContain(base.id);
  });

  it("a copy's style can't be changed; it stays the company template's", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    const saved = await sam.send<DocumentTemplate>("PUT", `/api/document-templates/${copy.id}`, {
      name: copy.name, content: { ...copy.draft, style: { ...copy.draft.style, accent: "#123456", bodyFont: "Helvetica" } },
    });
    expect(saved.draft.style).toEqual(base.draft.style);
    const published = await sam.send<DocumentTemplate>("POST", `/api/document-templates/${copy.id}/publish`, {});
    expect(published.draft.style).toEqual(base.draft.style);
  });

  it("a new company style reaches each copy as a new version; proposal versions keep theirs; an archived source's copies keep its last style", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    const blocks = copy.draft.blocks.slice(1);
    await sam.send("PUT", `/api/document-templates/${copy.id}`, { name: copy.name, content: { ...copy.draft, blocks } });
    await sam.send("POST", `/api/document-templates/${copy.id}/publish`, {});
    const proposal = await newProposal(await newEvent());
    const before = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, { templateId: copy.id });
    await saveVersion(proposal.id, { ...before.document, values: before.values });

    // The Admin publishes a new logo on the source.
    const style = await logoStyle(base, base.id);
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, style } });
    await admin.send("POST", `/api/document-templates/${base.id}/publish`, {});
    const after = await admin.send<DocumentTemplate>("GET", `/api/document-templates/${copy.id}`);
    expect(after.liveVersion?.number).toBe(2);
    expect(after.draft.style.logo).toEqual(style.logo);
    expect(after.draft.blocks.map((block) => block.id)).toEqual(blocks.map((block) => block.id));
    expect(after.unpublished).toBe(false);

    // The next proposal uses the new logo; the saved version still has the old template version.
    const next = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, { templateId: copy.id });
    expect(next.template.number).toBe(2);
    expect(next.template.content.style.logo).toEqual(style.logo);
    expect(next.template.content.blocks.map((block) => block.id)).toEqual(blocks.map((block) => block.id));
    const old = await sam.send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    expect(old.template.number).toBe(1);
    expect(old.template.content.style.logo).toBeNull();

    // Archived source: the copy keeps its last style when it publishes again.
    await db.update(schema.documentTemplates).set({ archivedAt: new Date() }).where(eq(schema.documentTemplates.id, base.id));
    const republished = await sam.send<DocumentTemplate>("POST", `/api/document-templates/${copy.id}/publish`, {});
    expect(republished.draft.style.logo).toEqual(style.logo);
  });

  it("another salesperson doesn't see the copy (404) or start from it", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    await sam.send("POST", `/api/document-templates/${copy.id}/publish`, {});
    for (const [method, path, body] of [
      ["GET", `/api/document-templates/${copy.id}`, undefined],
      ["PUT", `/api/document-templates/${copy.id}`, { name: "Sue's now", content: copy.draft }],
      ["POST", `/api/document-templates/${copy.id}/publish`, {}],
      ["POST", `/api/document-templates/${copy.id}/archive`, {}],
    ] as const) expect((await sue.call(method, path, body)).status, `${method} ${path}`).toBe(404);
    expect((await sue.send<TemplateSummary[]>("GET", "/api/document-templates")).map((one) => one.id)).not.toContain(copy.id);
    const suesClient = await sue.send<Client>("POST", "/api/clients", { name: "Synthetic Sue Co.", kind: "organization", contacts: [] }, 201);
    const suesEvent = await sue.send<FlowEvent>("POST", "/api/events", { title: "Sue's launch", date: "2026-12-06", startTime: "18:00", endTime: "21:00", guestCount: 20, clientId: suesClient.id }, 201);
    await leadOfEvent(db, suesEvent.id);
    const suesProposal = await sue.send<ProposalDetail>("POST", "/api/proposals", { eventId: suesEvent.id, title: "Launch" }, 201);
    const choices = await sue.send<{ id: string }[]>("GET", `/api/proposals/${suesProposal.id}/structured/templates`);
    expect(choices.map((one) => one.id)).not.toContain(copy.id);
    expect((await sue.call("POST", `/api/proposals/${suesProposal.id}/structured/new`, { templateId: copy.id })).status).toBe(404);
    // Sam deletes their own.
    expect((await sam.call("POST", `/api/document-templates/${copy.id}/archive`, {})).status).toBe(204);
  });

  it("the Admin sees everyone's copies and Make company template gives a restylable company template; the copy stays Sam's", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    await sam.send("POST", `/api/document-templates/${copy.id}/publish`, {});
    const listed = (await templates()).find((one) => one.id === copy.id);
    expect(listed).toMatchObject({ owner: { id: people.sam }, styleFrom: { id: base.id } });
    const seen = await admin.send<DocumentTemplate>("GET", `/api/document-templates/${copy.id}`);
    expect(seen.canEdit).toBe(false);
    expect((await admin.call("PUT", `/api/document-templates/${copy.id}`, { name: "Taken", content: seen.draft })).status).toBe(403);

    const made = await admin.send<DocumentTemplate>("POST", `/api/document-templates/${copy.id}/promote`, {}, 201);
    expect(made).toMatchObject({ name: "Sam's proposal", owner: null, styleFrom: null, canEdit: true, isDefault: false });
    expect(made.liveVersion?.number).toBe(1);
    // Its style is its own now: the Admin restyles it.
    const restyled = await admin.send<DocumentTemplate>("PUT", `/api/document-templates/${made.id}`, { name: made.name, content: { ...made.draft, style: { ...made.draft.style, accent: "#123456" } } });
    expect(restyled.draft.style.accent).toBe("#123456");
    expect((await sam.send<DocumentTemplate>("GET", `/api/document-templates/${copy.id}`)).owner?.id).toBe(people.sam);
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, made.id));
    expect(JSON.stringify(audit.changes)).toContain(copy.id);
    // Everyone who writes proposals may start from it.
    const proposal = await newProposal(await newEvent());
    const choices = await sam.send<{ id: string; group: string }[]>("GET", `/api/proposals/${proposal.id}/structured/templates`);
    expect(choices.find((one) => one.id === made.id)?.group).toBe("company");
  });

  it("New Template starts a personal draft from the base blocks, in the default template's style", async () => {
    const base = await defaultProposal();
    const style = await logoStyle(base, base.id);
    await admin.send("PUT", `/api/document-templates/${base.id}`, { name: base.name, content: { ...base.draft, blocks: base.draft.blocks.slice(1), style } });
    await admin.send("POST", `/api/document-templates/${base.id}/publish`, {});
    const mine = await sam.send<DocumentTemplate>("POST", "/api/document-templates/mine", { name: "Sam's own" }, 201);
    expect(mine).toMatchObject({ owner: { id: people.sam }, styleFrom: { id: base.id }, documentType: "proposal", isDefault: false, canEdit: true, liveVersion: null });
    expect(mine.draft.style.logo).toEqual(style.logo);
    expect(mine.draft.blocks.map((block) => block.id)).toEqual(baseProposalContent().blocks.map((block) => block.id));
    // The company's own list is unchanged, and someone who doesn't write proposals is refused.
    expect((await templates()).filter((one) => !one.owner && one.documentType === "proposal").map((one) => one.id)).toEqual([base.id]);
    expect((await kit.call("POST", "/api/document-templates/mine", { name: "Mine" })).status).toBe(403);
  });

  it("the owner duplicates their own template as it stands; no one else can", async () => {
    const base = await defaultProposal();
    const copy = await copyOf(sam, base.id, "Sam's proposal");
    const blocks = copy.draft.blocks.slice(2);
    await sam.send("PUT", `/api/document-templates/${copy.id}`, { name: copy.name, content: { ...copy.draft, blocks } });
    const again = await copyOf(sam, copy.id, "Copy of Sam's proposal");
    expect(again).toMatchObject({ name: "Copy of Sam's proposal", owner: { id: people.sam }, styleFrom: { id: base.id }, liveVersion: null });
    expect(again.draft.blocks.map((block) => block.id)).toEqual(blocks.map((block) => block.id));
    expect((await sue.call("POST", `/api/document-templates/${copy.id}/copy`, { name: "Sue's" })).status).toBe(404);
    expect((await admin.call("POST", `/api/document-templates/${copy.id}/copy`, { name: "The Admin's" })).status).toBe(404);
    // Each is on its owner's list only.
    expect((await sam.send<TemplateSummary[]>("GET", "/api/document-templates")).filter((one) => one.owner).map((one) => one.id).sort()).toEqual([copy.id, again.id].sort());
    expect((await sue.send<TemplateSummary[]>("GET", "/api/document-templates")).filter((one) => one.owner)).toEqual([]);
  });

  it("no one makes personal BEO or invoice templates", async () => {
    const list = await templates();
    for (const type of ["beo", "invoice"]) {
      const template = list.find((one) => one.documentType === type && one.isDefault)!;
      expect((await sam.call("POST", `/api/document-templates/${template.id}/copy`, { name: "Mine" })).status).toBe(403);
      expect((await admin.call("POST", `/api/document-templates/${template.id}/copy`, { name: "Mine" })).status).toBe(403);
    }
    // A personal template can't be the default either.
    const copy = await copyOf(sam, (await defaultProposal()).id, "Sam's proposal");
    await sam.send("POST", `/api/document-templates/${copy.id}/publish`, {});
    expect((await admin.call("POST", `/api/document-templates/${copy.id}/default`, {})).status).toBe(409);
  });
});
