import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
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
  proposals,
  proposalVersions,
  users,
  venues,
} from "../../db/schema";
import { addPricingTable, fillDocxTemplate, isPricingPlaceholder } from "./proposal-draft-docx";
import { eventDrinksFor } from "../events/drinks";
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

// What each record's draft is filled with: its details, the point of
// contact's name, phone and email (else the person who inquired), and no date
// while the record has none yet.
export async function draftValuesFor(db: DbLike, eventIds: string[]) {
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
      contactName: events.contactName,
      contactPhone: events.contactPhone,
      contactEmail: events.contactEmail,
      dateTbd: events.dateTbd,
      eventType: events.eventType,
      budget: events.budget,
      salesperson: users.name,
    })
    .from(events)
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
      // The budget text as typed.
      budget: row.budget,
      salesperson: row.salesperson ?? "",
    });
  }
  return values;
}

const fileNameFor = (title: string) => `${title.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "Proposal"}-draft.docx`;

// Makes the drafts the given proposals need: a first draft for one with no
// uploaded file, and a fresh one when the event's details changed under a draft
// that is still current. Does nothing without storage read/write or a template.
export async function ensureProposalDrafts(db: Db, env: Partial<Bindings>, proposalIds: string[]) {
  const files = env.FILES;
  if (!files?.get || !files.put || !proposalIds.length) return;
  const rows = await db
    .select({
      id: proposals.id,
      eventId: proposals.eventId,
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
  const values = await draftValuesFor(db, [...new Set(open.map((row) => row.eventId))]);
  // The Active proposal's Drinks lines follow the event's Drinks card.
  const drinks = await drinkLinesFor(db, [...new Set(open.filter((row) => row.active).map((row) => row.eventId))]);
  const pricingFor = (row: (typeof open)[number]) =>
    row.active ? withDrinkLines(row.pricing, drinks.get(row.eventId) ?? []) : row.pricing;
  const due = open
    .filter((row) => row.currentVersionId === null || !sameDraftValues(row.draft!.values, values.get(row.eventId) ?? {})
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
    const filledWith = values.get(row.eventId) ?? {};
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
      const [current] = await tx.select({ currentVersionId: proposals.currentVersionId, eventId: proposals.eventId, title: proposals.title })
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
      // The event's files list it, as an uploaded version.
      const [lastDocument] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
        .where(eq(attachments.documentId, row.id)).orderBy(desc(attachments.versionNumber)).limit(1);
      await tx.insert(attachments).values({
        recordType: "event", recordId: current.eventId, group: "generated",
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
