import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { uploadableProposalStages, DOCX_TYPE } from "../../../shared/proposals";
import {
  durationText,
  longDate,
  sameDraftValues,
  twelveHour,
  type DraftValues,
} from "../../../shared/proposal-drafts";
import { utcToBusinessTime } from "../../../shared/time";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import {
  attachments,
  clientContacts,
  clients,
  eventDrinks,
  events,
  leads,
  proposals,
  proposalVersions,
  users,
  venues,
} from "../../db/schema";
import { addPricingTable, fillDocxTemplate, isPricingPlaceholder } from "./proposal-draft-docx";
import { eventDrinksFor } from "../events/drinks";
import { leadTitle } from "../leads/lead-columns";
import { drinkPackageLines, pricingOf, syncDrinkLines, type PricedLine, type ProposalPricing } from "../../../shared/proposal-pricing";

// Generated proposal drafts (generator). A proposal with no
// uploaded file gets version 1 filled in from the Admin's proposal template
// (Documents › Templates). While the draft is still the current version, a change
// to the event's details makes a fresh draft version (option A:
// "until someone edits the proposal", i.e. uploads a version of their own).

// At most this many drafts are made per request, so a large backlog can't slow
// the Proposals page down much; the rest follow on the next visits.
const DRAFTS_PER_REQUEST = 10;

// The proposal template: the newest ready Word file of type "template", preferring
// one whose name says "proposal".
export async function findProposalTemplate(db: DbLike) {
  const [row] = await db
    .select({ id: attachments.id, variants: attachments.variants, name: attachments.displayName, fileName: attachments.fileName })
    .from(attachments)
    .where(and(
      eq(attachments.docType, "template"),
      eq(attachments.status, "ready"),
      isNull(attachments.archivedAt),
      sql`lower(${attachments.fileName}) like '%.docx'`,
    ))
    .orderBy(
      desc(sql`(coalesce(${attachments.displayName}, '') || ' ' || ${attachments.fileName}) ilike '%proposal%'`),
      desc(attachments.createdAt),
    )
    .limit(1);
  const original = row?.variants.find((variant) => variant.name === "original") ?? row?.variants[0];
  return row && original ? { id: row.id, key: original.key } : null;
}

// What each lead's draft is filled with: its details, the point of contact's
// name, phone and email (else the person who inquired), and no date while the
// lead has none yet.
export async function draftValuesFor(db: DbLike, leadIds: string[]) {
  const values = new Map<string, DraftValues>();
  if (!leadIds.length) return values;
  const poc = alias(clientContacts, "poc");
  const rows = await db
    .select({
      id: leads.id,
      eventName: leads.eventName,
      eventDate: leads.eventDate,
      startTime: leads.startTime,
      endTime: leads.endTime,
      location: leads.location,
      guestCount: leads.guestCount,
      venue: venues.name,
      client: clients.name,
      pocName: poc.name,
      pocPhone: poc.phone,
      pocEmail: poc.email,
      contactName: leads.name,
      contactPhone: leads.phone,
      contactEmail: leads.email,
      eventType: leads.eventType,
      budget: leads.budget,
      salesperson: users.name,
    })
    .from(leads)
    .leftJoin(venues, eq(venues.id, leads.venueId))
    .leftJoin(clients, eq(clients.id, leads.clientId))
    .leftJoin(poc, eq(poc.id, leads.pocContactId))
    .leftJoin(users, eq(users.id, leads.assignedSalespersonId))
    .where(inArray(leads.id, leadIds));
  const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  for (const row of rows) {
    const start = row.eventDate ? row.startTime : null;
    const end = start ? row.endTime : null;
    // An end before the start is the next day.
    const minutes = start && end ? (minutesOf(end) - minutesOf(start) + 1440) % 1440 : 0;
    const guests = row.guestCount;
    values.set(row.id, {
      eventTitle: leadTitle(row.eventName, row.contactName),
      clientName: row.pocName || row.client || row.contactName || "",
      phone: row.pocPhone || row.contactPhone || "",
      email: row.pocEmail || row.contactEmail || "",
      location: row.location || row.venue || "",
      guestCount: guests === null || guests === undefined ? "" : String(guests),
      date: row.eventDate ? longDate(row.eventDate) : "",
      duration: minutes > 0 ? durationText(minutes) : "",
      startTime: start ? twelveHour(start) : "",
      endTime: end ? twelveHour(end) : "",
      time: !start ? "" : end ? `${twelveHour(start)} – ${twelveHour(end)}` : twelveHour(start),
      eventType: row.eventType,
      // The budget text as typed.
      budget: row.budget,
      salesperson: row.salesperson ?? "",
    });
  }
  return values;
}

// The same values for an event's own documents (its BEO and invoice), from the
// event: its title, times, address, guests, client and point of contact. The
// inquiring person and the budget are its lead's, when it has one.
export async function eventDocumentValuesFor(db: DbLike, eventIds: string[]) {
  const values = new Map<string, DraftValues>();
  if (!eventIds.length) return values;
  const poc = alias(clientContacts, "poc");
  const rows = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      address: events.address,
      guestCount: events.guestCount,
      venue: venues.name,
      client: clients.name,
      pocName: poc.name,
      pocPhone: poc.phone,
      pocEmail: poc.email,
      contactName: leads.name,
      contactPhone: leads.phone,
      contactEmail: leads.email,
      dateTbd: events.dateTbd,
      eventType: events.eventType,
      budget: leads.budget,
      salesperson: users.name,
    })
    .from(events)
    .leftJoin(leads, eq(leads.id, events.leadId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(poc, eq(poc.id, events.pocContactId))
    .leftJoin(users, eq(users.id, events.assignedSalespersonId))
    .where(inArray(events.id, eventIds));
  for (const row of rows) {
    const start = utcToBusinessTime(row.startsAt);
    const end = row.endsAt ? utcToBusinessTime(row.endsAt) : null;
    const minutes = row.endsAt ? Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000) : 0;
    const guests = row.guestCount;
    const timed = !row.dateTbd;
    values.set(row.id, {
      eventTitle: row.title || "",
      clientName: row.pocName || row.client || row.contactName || "",
      phone: row.pocPhone || row.contactPhone || "",
      email: row.pocEmail || row.contactEmail || "",
      location: row.address || row.venue || "",
      guestCount: guests === null || guests === undefined ? "" : String(guests),
      date: timed ? longDate(start.date) : "",
      duration: minutes > 0 ? durationText(minutes) : "",
      startTime: timed ? twelveHour(start.time) : "",
      endTime: timed && end ? twelveHour(end.time) : "",
      time: !timed ? "" : end ? `${twelveHour(start.time)} – ${twelveHour(end.time)}` : twelveHour(start.time),
      eventType: row.eventType,
      budget: row.budget ?? "",
      salesperson: row.salesperson ?? "",
    });
  }
  return values;
}

const fileNameFor = (title: string) => `${title.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "Proposal"}-draft.docx`;

// Makes the drafts the given proposals need: a first draft for one with no
// uploaded file, and a fresh one when the lead's details changed under a draft
// that is still current. Does nothing without storage read/write or a template.
export async function ensureProposalDrafts(db: Db, env: Partial<Bindings>, proposalIds: string[]) {
  const files = env.FILES;
  if (!files?.get || !files.put || !proposalIds.length) return;
  const rows = await db
    .select({
      id: proposals.id,
      leadId: proposals.leadId,
      title: proposals.title,
      stage: proposals.stage,
      currentVersionId: proposals.currentVersionId,
      active: proposals.active,
      draft: proposalVersions.draft,
      pricing: proposalVersions.pricing,
    })
    .from(proposals)
    .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
    .where(and(inArray(proposals.id, proposalIds), isNull(proposals.archivedAt)));
  const open = rows.filter((row) => (uploadableProposalStages as readonly string[]).includes(row.stage)
    && (row.currentVersionId === null || row.draft !== null));
  if (!open.length) return;
  const values = await draftValuesFor(db, [...new Set(open.map((row) => row.leadId))]);
  // The Active proposal's Drinks lines follow its lead's event's Drinks card,
  // once the lead has an event.
  const activeLeads = [...new Set(open.filter((row) => row.active).map((row) => row.leadId))];
  const eventOfLead = new Map((activeLeads.length
    ? await db.select({ id: events.id, leadId: events.leadId }).from(events)
      .where(and(inArray(events.leadId, activeLeads), ne(events.status, "canceled")))
    : []).map((event) => [event.leadId!, event.id]));
  const drinks = await drinkLinesFor(db, [...eventOfLead.values()]);
  const pricingFor = (row: (typeof open)[number]) => {
    const eventId = row.active ? eventOfLead.get(row.leadId) : undefined;
    return eventId ? withDrinkLines(row.pricing, drinks.get(eventId) ?? []) : row.pricing;
  };
  const due = open
    .filter((row) => row.currentVersionId === null || !sameDraftValues(row.draft!.values, values.get(row.leadId) ?? {})
      || JSON.stringify(pricingFor(row)) !== JSON.stringify(row.pricing))
    .slice(0, DRAFTS_PER_REQUEST);
  if (!due.length) return;
  const template = await findProposalTemplate(db);
  if (!template) return;
  const object = await files.get(template.key);
  if (!object) return;
  const templateBytes = new Uint8Array(await object.arrayBuffer());
  for (const row of due) {
    const pricing = pricingFor(row);
    const filledWith = values.get(row.leadId) ?? {};
    const filled = fillDocxTemplate(templateBytes, filledWith);
    // A version saved from the proposal page keeps its priced lines.
    const bytes = pricing ? addPricingTable(filled.bytes, pricing) : filled.bytes;
    const unfilled = pricing ? filled.unfilled.filter((label) => !isPricingPlaceholder(label)) : filled.unfilled;
    const versionId = crypto.randomUUID();
    const docx = {
      key: `proposal/${row.id}/${versionId}/proposal.docx`,
      fileName: fileNameFor(row.title),
      contentType: DOCX_TYPE,
      size: bytes.length,
    };
    await files.put(docx.key, Uint8Array.from(bytes).buffer, { httpMetadata: { contentType: DOCX_TYPE } });
    await db.transaction(async (tx) => {
      // Someone uploaded (or another request drafted) meanwhile: leave it.
      const [current] = await tx.select({ currentVersionId: proposals.currentVersionId, leadId: proposals.leadId, title: proposals.title })
        .from(proposals).where(eq(proposals.id, row.id)).for("update");
      if (!current || current.currentVersionId !== row.currentVersionId) return;
      const [{ last }] = await tx
        .select({ last: sql<number>`coalesce(max(${proposalVersions.number}), 0)::int` })
        .from(proposalVersions)
        .where(eq(proposalVersions.proposalId, row.id));
      await tx.insert(proposalVersions).values({
        id: versionId,
        proposalId: row.id,
        number: last + 1,
        status: "ready",
        docx,
        completedAt: new Date(),
        draft: { values: filledWith, unfilled },
        pricing,
      });
      await tx.update(proposals).set({ currentVersionId: versionId, sentAt: null, sentMethod: null }).where(eq(proposals.id, row.id));
      // The lead's files list it, as an uploaded version.
      const [lastDocument] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
        .where(eq(attachments.documentId, row.id)).orderBy(desc(attachments.versionNumber)).limit(1);
      await tx.insert(attachments).values({
        recordType: "lead", recordId: current.leadId, group: "generated",
        fileName: docx.fileName, documentId: row.id, displayName: current.title,
        docType: "proposal", versionNumber: (lastDocument?.versionNumber ?? 0) + 1, status: "ready",
        variants: [{ name: "original", key: docx.key, contentType: docx.contentType, size: docx.size }],
      });
    });
  }
}

// Each event's Drinks lines: one per package on its Drinks card
// (custom packages included), priced as the card prices them.
export async function drinkLinesFor(db: DbLike, eventIds: string[]): Promise<Map<string, PricedLine[]>> {
  const result = new Map<string, PricedLine[]>();
  if (!eventIds.length) return result;
  const rows = await db.select({ event: events }).from(eventDrinks).innerJoin(events, eq(events.id, eventDrinks.eventId))
    .where(inArray(eventDrinks.eventId, eventIds));
  for (const { event } of rows)
    result.set(event.id, drinkPackageLines((await eventDrinksFor(db, event)).packages, event.guestCount));
  return result;
}

// A version's pricing with its Drinks lines brought in line; unchanged (the
// same object) when there is nothing to change.
export function withDrinkLines(pricing: ProposalPricing | null, wanted: PricedLine[]): ProposalPricing | null {
  const lines = syncDrinkLines(pricing?.lines ?? [], wanted);
  if (JSON.stringify(lines) === JSON.stringify(pricing?.lines ?? [])) return pricing;
  return pricingOf(lines, pricing?.percentRows ?? []);
}
