import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { isAutomatedTemplateKey } from "../../../shared/client-emails";
import {
  emailDraftedSummary,
  emailTemplateInputSchema,
  seededEmailTemplates,
  type EmailAudience,
  type EmailFill,
  type EmailTemplate,
  type EmailTemplateInput,
} from "../../../shared/email-templates";
import { handleLabel } from "../../../shared/influencers";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { clientContacts, clients, emailTemplates, events, leads, users, venues } from "../../db/schema";
import { leadTitle } from "../leads/lead-columns";
import { findVisibleLead } from "../leads/leads";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { getEvent } from "../events/events";
import { addInfluencerActivity, getInfluencer } from "../home/influencers";
import { logCommunication } from "../sales/communications";
import { getCachedSettings } from "./settings";

// Email templates, in Company settings › Company › Templates (the company's) and Settings
// › My Templates (a person's own). Company templates (shared) are kept by their
// audience's managers: Clients by Admins and Sales Managers
// (email_templates.manage), Influencers by marketing.write. Everyone
// who drafts an audience's emails (canUseEmailTemplates) keeps personal
// templates of their own beside them; a personal template is seen by its owner
// and the Admin only (404 for anyone else), and the Admin may copy one as a new
// company template. The seeded templates are written once each, the first
// time templates are read; a deleted one stays deleted.

type Row = typeof emailTemplates.$inferSelect;

export const canManageEmailTemplates = (actor: Actor, audience: EmailAudience) =>
  can(actor, audience === "clients" ? "email_templates.manage" : "marketing.write");
// Who may use (read) an audience's templates and keep personal ones: anyone
// who can see clients, and everyone for influencers (Marketing is readable by all).
export const canUseEmailTemplates = (actor: Actor, audience: EmailAudience) =>
  can(actor, audience === "clients" ? "clients.read" : "marketing.read");
// The Admin sees everyone's personal templates.
const isAdmin = (actor: Actor) => can(actor, "settings.manage");

export async function ensureSeededEmailTemplates(db: DbLike) {
  const existing = await db.select({ seedKey: emailTemplates.seedKey }).from(emailTemplates);
  const have = new Set(existing.map((row) => row.seedKey));
  const missing = seededEmailTemplates.filter((seed) => !have.has(seed.key));
  if (!missing.length) return;
  await db.insert(emailTemplates).values(missing.map((seed) => ({
    name: seed.name, audience: seed.audience, subject: seed.subject, body: seed.body, shared: true, seedKey: seed.key,
  }))).onConflictDoNothing();
}

const groupOf = (actor: Actor, row: Row) => (row.shared ? "company" : row.ownerId === actor.userId ? "mine" : "others");
// A company template is changed by its audience's managers; a personal one by
// its owner only (the Admin reads others' and may copy them).
const mayEdit = (actor: Actor, row: Pick<Row, "shared" | "ownerId" | "audience">) =>
  row.shared ? canManageEmailTemplates(actor, row.audience) : row.ownerId === actor.userId && canUseEmailTemplates(actor, row.audience);

const toTemplate = (actor: Actor, row: Row, ownerName: string | null): EmailTemplate => ({
  id: row.id,
  name: row.name,
  audience: row.audience,
  subject: row.subject,
  body: row.body,
  shared: row.shared,
  ownerId: row.ownerId,
  ownerName,
  group: groupOf(actor, row),
  canEdit: mayEdit(actor, row),
  updatedAt: row.updatedAt.toISOString(),
});

// Company templates and the viewer's own personal ones; the Admin sees every
// personal template too.
const visible = (actor: Actor) =>
  isAdmin(actor) ? undefined : or(eq(emailTemplates.shared, true), eq(emailTemplates.ownerId, actor.userId));
// A person who lost an audience's drafting access keeps their templates
// stored; they show again when the access comes back.
const audiencesFor = (actor: Actor) =>
  (["clients", "influencers"] as const).filter((one) => canUseEmailTemplates(actor, one) || canManageEmailTemplates(actor, one));

export async function listEmailTemplates(db: DbLike, actor: Actor, audience?: EmailAudience): Promise<EmailTemplate[]> {
  const audiences = audiencesFor(actor).filter((one) => !audience || one === audience);
  if (audience && !audiences.length) throw forbidden();
  await ensureSeededEmailTemplates(db);
  const rows = await db
    .select({ row: emailTemplates, ownerName: users.name })
    .from(emailTemplates)
    .leftJoin(users, eq(users.id, emailTemplates.ownerId))
    .where(and(isNull(emailTemplates.archivedAt), visible(actor)))
    .orderBy(asc(emailTemplates.audience), asc(emailTemplates.name));
  return rows.filter(({ row }) => audiences.includes(row.audience)).map(({ row, ownerName }) => toTemplate(actor, row, ownerName));
}

// A template the viewer may see (404 otherwise, so a personal template's
// existence isn't shown to anyone but its owner and the Admin).
async function findVisible(db: DbLike, actor: Actor, id: string) {
  const [row] = await db.select().from(emailTemplates)
    .where(and(eq(emailTemplates.id, id), isNull(emailTemplates.archivedAt), visible(actor)));
  if (!row || !audiencesFor(actor).includes(row.audience)) throw notFound("Email template");
  return row;
}

async function findEditable(db: DbLike, actor: Actor, id: string) {
  const row = await findVisible(db, actor, id);
  if (!mayEdit(actor, row)) throw forbidden();
  return row;
}

async function withOwner(db: DbLike, actor: Actor, row: Row) {
  const [owner] = row.ownerId ? await db.select({ name: users.name }).from(users).where(eq(users.id, row.ownerId)) : [];
  return toTemplate(actor, row, owner?.name ?? null);
}

const snapshot = (row: Row) => ({ name: row.name, audience: row.audience, subject: row.subject, shared: row.shared });

const usedAutomatically = (what: string) =>
  new ApiError(409, "TEMPLATE_IN_USE", `An automatic email uses this template, so it can't be ${what}. You can change its wording.`);

// A company template needs its audience's managers; a personal one anyone who
// drafts that audience's emails.
const mayCreate = (actor: Actor, audience: EmailAudience, shared: boolean) =>
  shared ? canManageEmailTemplates(actor, audience) : canUseEmailTemplates(actor, audience);

export async function createEmailTemplate(db: Db, actor: Actor, input: EmailTemplateInput): Promise<EmailTemplate> {
  const values = emailTemplateInputSchema.parse(input);
  if (!mayCreate(actor, values.audience, values.shared)) throw forbidden();
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(emailTemplates)
      .values({ ...values, ownerId: actor.userId, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "email_template", entityId: row.id, action: "create", before: null, after: snapshot(row) });
    return withOwner(tx, actor, row);
  });
}

export async function updateEmailTemplate(db: Db, actor: Actor, id: string, input: EmailTemplateInput): Promise<EmailTemplate> {
  const values = emailTemplateInputSchema.parse(input);
  return db.transaction(async (tx) => {
    const before = await findEditable(tx, actor, id);
    if ((values.audience !== before.audience || values.shared !== before.shared) && !mayCreate(actor, values.audience, values.shared)) throw forbidden();
    if (isAutomatedTemplateKey(before.seedKey) && (!values.shared || values.audience !== before.audience))
      throw usedAutomatically(values.shared ? "moved to another audience" : "made personal");
    // A seeded or someone else's shared template keeps its owner; making one
    // personal makes it the editor's.
    const ownerId = values.shared ? before.ownerId : actor.userId;
    const [row] = await tx.update(emailTemplates)
      .set({ ...values, ownerId, updatedBy: actor.userId })
      .where(eq(emailTemplates.id, id))
      .returning();
    await writeAudit(tx, actor, { entityType: "email_template", entityId: id, action: "update", before: snapshot(before), after: snapshot(row) });
    return withOwner(tx, actor, row);
  });
}

export async function archiveEmailTemplate(db: Db, actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const before = await findEditable(tx, actor, id);
    if (isAutomatedTemplateKey(before.seedKey)) throw usedAutomatically("deleted");
    await tx.update(emailTemplates).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(emailTemplates.id, id));
    await writeAudit(tx, actor, { entityType: "email_template", entityId: id, action: "archive", before: snapshot(before), after: snapshot(before) });
  });
}

// Make company template (the Admin): someone's personal template copied as a
// new company template; the owner keeps theirs. Audited on the new template,
// naming the one it was made from.
export async function promoteEmailTemplate(db: Db, actor: Actor, id: string): Promise<EmailTemplate> {
  if (!isAdmin(actor)) throw forbidden();
  return db.transaction(async (tx) => {
    const source = await findVisible(tx, actor, id);
    if (source.shared) throw new ApiError(409, "ALREADY_COMPANY", "This is already a company template.");
    const [row] = await tx.insert(emailTemplates)
      .values({
        name: source.name, audience: source.audience, subject: source.subject, body: source.body, shared: true,
        ownerId: actor.userId, createdBy: actor.userId, updatedBy: actor.userId,
      })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "email_template", entityId: row.id, action: "create", before: null,
      after: { ...snapshot(row), madeFrom: source.id, madeFromOwner: source.ownerId },
    });
    return withOwner(tx, actor, row);
  });
}

// The Your fields: whoever is signed in and drafting, from their staff profile
// (the title is the one proposals print).
async function yourFill(db: DbLike, actor: Actor) {
  const [you] = await db.select({ name: users.name, email: users.email, mobile: users.mobile, title: users.proposalTitle })
    .from(users).where(eq(users.id, actor.userId));
  return { your_name: you?.name ?? "", your_email: you?.email ?? "", your_phone: you?.mobile ?? "", your_title: you?.title ?? "" };
}

// What a lead fills into a Clients template: the client's point of contact,
// else the person who inquired, and what they asked for. The email is filled
// only for those who may see contact details.
export async function emailFillForLead(db: Db, actor: Actor, leadId: string): Promise<EmailFill> {
  if (!canUseEmailTemplates(actor, "clients")) throw forbidden();
  const lead = await findVisibleLead(db, actor, leadId);
  const [client] = lead.clientId ? await db.select({ name: clients.name }).from(clients).where(eq(clients.id, lead.clientId)) : [];
  const contacts = lead.clientId
    ? await db.select({ id: clientContacts.id, name: clientContacts.name, email: clientContacts.email })
      .from(clientContacts)
      .where(and(eq(clientContacts.clientId, lead.clientId), isNull(clientContacts.archivedAt)))
      .orderBy(asc(clientContacts.sortOrder))
    : [];
  const contact = contacts.find((one) => one.id === lead.pocContactId) ?? contacts[0];
  const personName = contact?.name || lead.name;
  const email = contact?.email || lead.email;
  const [venue] = lead.venueId ? await db.select({ name: venues.name }).from(venues).where(eq(venues.id, lead.venueId)) : [];
  const [salesperson] = lead.assignedSalespersonId
    ? await db.select({ name: users.name, email: users.email, mobile: users.mobile }).from(users).where(eq(users.id, lead.assignedSalespersonId))
    : [];
  const settings = await getCachedSettings(db);
  return {
    to: can(actor, "contacts.read") ? email : "",
    values: {
      client_first_name: personName.trim().split(/\s+/)[0] ?? "",
      client_name: client?.name ?? personName,
      event_name: leadTitle(lead.eventName, lead.name),
      event_type: lead.eventType,
      event_date: lead.eventDate ? formatBusinessDate(lead.eventDate) : "",
      event_time: lead.eventDate && lead.startTime ? formatBusinessTime(lead.startTime) : "",
      venue: venue?.name ?? lead.location,
      guest_count: lead.guestCount == null ? "" : String(lead.guestCount),
      salesperson_name: salesperson?.name ?? "",
      salesperson_email: salesperson?.email ?? "",
      salesperson_phone: salesperson?.mobile ?? "",
      ...(await yourFill(db, actor)),
      company_name: settings.company.name,
      proposal_link: "",
    },
  };
}

// What an event fills into a Clients template. The client's email is
// filled only for those who may see contact details.
export async function emailFillForEvent(db: Db, actor: Actor, eventId: string): Promise<EmailFill> {
  if (!canUseEmailTemplates(actor, "clients")) throw forbidden();
  const event = await getEvent(db, actor, eventId);
  // The person who inquired, from the event's lead.
  const [record] = await db.select({ contactName: leads.name, contactEmail: leads.email })
    .from(events).innerJoin(leads, eq(leads.id, events.leadId)).where(eq(events.id, eventId));
  const contacts = event.client
    ? await db.select({ id: clientContacts.id, name: clientContacts.name, email: clientContacts.email })
      .from(clientContacts)
      .where(and(eq(clientContacts.clientId, event.client.id), isNull(clientContacts.archivedAt)))
      .orderBy(asc(clientContacts.sortOrder))
    : [];
  const contact = contacts.find((one) => one.id === event.pocContactId) ?? contacts[0];
  const personName = contact?.name || record?.contactName || "";
  const email = contact?.email || record?.contactEmail || "";
  const [salesperson] = event.assignedSalespersonId
    ? await db.select({ name: users.name, email: users.email, mobile: users.mobile }).from(users).where(eq(users.id, event.assignedSalespersonId))
    : [];
  const settings = await getCachedSettings(db);
  const contactsShown = can(actor, "contacts.read");
  return {
    to: contactsShown ? email : "",
    values: {
      client_first_name: personName.trim().split(/\s+/)[0] ?? "",
      client_name: event.client?.name ?? personName,
      event_name: event.title,
      event_type: event.eventType ?? "",
      event_date: event.dateTbd ? "" : formatBusinessDate(event.date),
      event_time: event.dateTbd ? "" : formatBusinessTime(event.startTime),
      venue: event.venue?.name ?? "",
      guest_count: event.guestCount == null ? "" : String(event.guestCount),
      salesperson_name: salesperson?.name ?? "",
      salesperson_email: salesperson?.email ?? "",
      salesperson_phone: salesperson?.mobile ?? "",
      ...(await yourFill(db, actor)),
      company_name: settings.company.name,
      // No client-facing proposal link exists yet: the field stays highlighted
      // for the salesperson to paste one in.
      proposal_link: "",
    },
  };
}

// What an influencer fills into an Influencers template. The
// handle is the largest channel's; the email is filled only for those who may
// see contact details. Event fields stay highlighted for the sender to type in.
export async function emailFillForInfluencer(db: Db, actor: Actor, influencerId: string): Promise<EmailFill> {
  if (!canUseEmailTemplates(actor, "influencers")) throw forbidden();
  const influencer = await getInfluencer(db, actor, influencerId);
  const you = await yourFill(db, actor);
  const settings = await getCachedSettings(db);
  return {
    to: influencer.email ?? "",
    values: {
      influencer_name: influencer.name,
      influencer_handle: influencer.largest ? handleLabel(influencer.largest.handle) : (influencer.channels[0] ? handleLabel(influencer.channels[0].handle) : ""),
      event_name: "",
      event_date: "",
      venue: "",
      ...you,
      // Templates saved before Your name was a field.
      sender_name: you.your_name,
      company_name: settings.company.name,
    },
  };
}

async function usableTemplate(db: Db, actor: Actor, id: string, audience: EmailAudience) {
  const row = await findVisible(db, actor, id);
  if (row.audience !== audience) {
    throw new ApiError(400, "INVALID_REQUEST", audience === "clients"
      ? "Only Clients templates are drafted from an event or a lead."
      : "Only Influencers templates are drafted from an influencer.");
  }
  return row;
}

// What an email was drafted from: a template, or nothing but its own subject.
type DraftedFrom = { templateId: string } | { subject: string };
const draftedSummary = async (db: Db, actor: Actor, from: DraftedFrom, audience: EmailAudience) =>
  "templateId" in from
    ? `Email drafted from ${(await usableTemplate(db, actor, from.templateId, audience)).name}`
    : emailDraftedSummary(from.subject);

// Drafting an email notes "Email drafted from <template>", or "Email drafted:
// <subject>" without one, on the event's or lead's communication log, for those
// who can log there.
export async function noteEmailDrafted(db: Db, actor: Actor, target: { eventId: string } | { leadId: string }, from: DraftedFrom) {
  if (!can(actor, "clients.write")) throw forbidden();
  const summary = await draftedSummary(db, actor, from, "clients");
  return logCommunication(db, actor, { ...target, kind: "email", summary });
}

// The same note on an influencer's activity, for anyone who may
// read Marketing: drafting an email changes nothing else about the influencer.
export async function noteInfluencerEmailDrafted(db: Db, actor: Actor, influencerId: string, from: DraftedFrom) {
  if (!can(actor, "marketing.read")) throw forbidden();
  const summary = await draftedSummary(db, actor, from, "influencers");
  await getInfluencer(db, actor, influencerId);
  return db.transaction((tx) => addInfluencerActivity(tx, actor, influencerId, "email", summary));
}
