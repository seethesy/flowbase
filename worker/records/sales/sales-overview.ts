import { and, asc, eq, gte, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { openLeadStatuses } from "../../../shared/leads";
import type { ProposalStage } from "../../../shared/proposals";
import { SALES_NEEDS_ACTION_LIMIT, type SalesOverview } from "../../../shared/sales";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { contracts, events, leads, leadStatusHistory, proposals, proposalVersions } from "../../db/schema";
import { forbidden } from "../../hono";
import { can, leadScope } from "../../policy";
import { inEventsHeading, visibleEvents } from "../events/events";
import { leadDashboard, proposalTotalCents } from "../leads/lead-dashboard";
import { visibleLeads } from "../leads/leads";
import { listInvoices } from "./invoices";

// Sales › Overview: the four tiles and the Needs action list. Each
// part follows the viewer's own scope (a salesperson's own records)
// and is null when their role may not see it.
type NeedsAction = SalesOverview["needsAction"][number];
const openProposalStages: readonly ProposalStage[] = openLeadStatuses;
// A lead's event start: its date at its start time (noon with none).
const leadStart = (lead: { eventDate: string | null; startTime: string | null }) => {
  if (!lead.eventDate) return null;
  try {
    return businessTimeToUtc(lead.eventDate, lead.startTime ?? "12:00").toISOString();
  } catch {
    return businessTimeToUtc(lead.eventDate, "12:00").toISOString();
  }
};

export async function salesOverview(db: DbLike, actor: Actor, now = new Date()): Promise<SalesOverview> {
  const scope = leadScope(actor);
  if (scope === "none" || scope === "staffed") throw forbidden();
  const today = utcToBusinessTime(now).date;
  const monthStart = `${today.slice(0, 8)}01`;
  const nextMonth = addLocalDays(`${today.slice(0, 8)}28`, 4).slice(0, 8) + "01";
  const ownLeads = and(visibleLeads(actor), isNull(leads.archivedAt));
  const proposalsRead = can(actor, "proposals.read");

  // Booked this month: leads that are Closed and became Closed this month.
  const bookedIds = db
    .select({ id: leadStatusHistory.leadId })
    .from(leadStatusHistory)
    .where(and(
      eq(leadStatusHistory.toStatus, "closed"),
      gte(leadStatusHistory.createdAt, businessTimeToUtc(monthStart, "00:00")),
      lt(leadStatusHistory.createdAt, businessTimeToUtc(nextMonth, "00:00")),
    ));
  const [booked] = await db
    .select({ count: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${proposalTotalCents}), 0)::float8` })
    .from(leads)
    .where(and(ownLeads, eq(leads.status, "closed"), inArray(leads.id, bookedIds)));

  // Pipeline value: open proposals' current versions.
  const [pipeline] = proposalsRead
    ? await db
      .select({ cents: sql<number>`coalesce(sum((${proposalVersions.pricing} ->> 'totalCents')::bigint), 0)::float8` })
      .from(proposals)
      .innerJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .innerJoin(leads, eq(leads.id, proposals.leadId))
      .where(and(ownLeads, isNull(proposals.archivedAt), inArray(proposals.stage, [...openProposalStages])))
    : [];

  // Conversion: the lead dashboard's rate over the last 90 days.
  const conversion = (await leadDashboard(db, actor, { from: addLocalDays(today, -89), to: today }, now)).totals;

  // Events in the next 7 days: booked events the viewer can open.
  const eventsRead = can(actor, "events.read");
  const [upcoming] = eventsRead
    ? await db
      .select({ count: sql<number>`count(*)::int` })
      .from(events)
      .where(and(
        visibleEvents(actor),
        isNull(events.archivedAt),
        inEventsHeading(),
        eq(events.internal, false),
        gte(events.startsAt, now),
        lt(events.startsAt, new Date(now.getTime() + 7 * 86_400_000)),
      ))
    : [];

  // Needs action, soonest event first (a lead with no date yet comes last).
  const waiting: NeedsAction[] = proposalsRead
    ? (await db
      .select({ id: proposals.id, leadId: leads.id, eventId: leads.eventId, title: proposals.title, eventDate: leads.eventDate, startTime: leads.startTime,
        cents: sql<number | null>`(${proposalVersions.pricing} ->> 'totalCents')::float8` })
      .from(proposals)
      .innerJoin(leads, eq(leads.id, proposals.leadId))
      .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .where(and(ownLeads, isNull(proposals.archivedAt), eq(proposals.stage, "p_sent")))
      .orderBy(sql`${leads.eventDate} asc nulls last`)
      .limit(SALES_NEEDS_ACTION_LIMIT))
      .map((row) => ({ kind: "proposal", id: row.id, leadId: row.leadId, eventId: row.eventId, title: row.title, eventStartsAt: leadStart(row),
        amountCents: row.cents === null ? null : Number(row.cents) }))
    : [];
  // Leads at Closing whose event has no signed contract.
  const unsigned: NeedsAction[] = (await db
    .select({ id: events.id, leadId: leads.id, title: events.title, startsAt: events.startsAt })
    .from(leads)
    .innerJoin(events, eq(events.leadId, leads.id))
    .where(and(ownLeads, eq(leads.status, "closing"), isNull(events.archivedAt),
      notExists(db.select({ id: contracts.id }).from(contracts).where(and(eq(contracts.eventId, events.id), isNull(contracts.archivedAt))))))
    .orderBy(asc(events.startsAt))
    .limit(SALES_NEEDS_ACTION_LIMIT))
    .map((row) => ({ kind: "contract", id: row.id, leadId: row.leadId, eventId: row.id, title: row.title, eventStartsAt: row.startsAt.toISOString(), amountCents: null }));
  const due: NeedsAction[] = [];
  if (can(actor, "payments.record")) {
    const unpaid = (await listInvoices(db, actor)).filter((invoice) => invoice.status !== "paid" && !invoice.needsLines && invoice.balanceDue > 0);
    const starts = new Map((unpaid.length
      ? await db.select({ id: events.id, startsAt: events.startsAt }).from(events).where(inArray(events.id, unpaid.map((invoice) => invoice.eventId)))
      : []).map((row) => [row.id, row.startsAt.toISOString()]));
    for (const invoice of unpaid)
      due.push({ kind: "invoice", id: invoice.id, leadId: null, eventId: invoice.eventId, title: `${invoice.number} · ${invoice.clientName || invoice.eventTitle}`,
        eventStartsAt: starts.get(invoice.eventId) ?? businessTimeToUtc(invoice.eventDate, "12:00").toISOString(), amountCents: invoice.balanceDue });
  }
  const needsAction = [...waiting, ...unsigned, ...due]
    .sort((a, b) => (a.eventStartsAt ?? "9999").localeCompare(b.eventStartsAt ?? "9999"))
    .slice(0, SALES_NEEDS_ACTION_LIMIT);

  return {
    bookedThisMonth: { count: Number(booked?.count ?? 0), cents: Number(booked?.cents ?? 0) },
    pipelineCents: proposalsRead ? Number(pipeline?.cents ?? 0) : null,
    conversion: { rate: conversion.conversionRate, leads: conversion.leads, converted: conversion.converted },
    eventsNext7Days: eventsRead ? Number(upcoming?.count ?? 0) : null,
    needsAction,
  };
}
