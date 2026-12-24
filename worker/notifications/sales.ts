import { and, eq, isNull } from "drizzle-orm";
import { formatCents, paymentMethodLabels } from "../../shared/payments";
import { proposalPath } from "../../shared/proposals";
import { clients, events, leads, payments, proposals } from "../db/schema";
import { leadTitle } from "../records/leads/lead-columns";
import { leadSalespersonIdsOf, salespersonIdsOf } from "../records/sales/salespeople";
import type { Subscriber } from "./fanout";

// What a salesperson hears about their own leads and events. Both read the
// record when they run, so one deleted in the meantime tells nobody.

// proposal.answered: the client signed or declined. The lead and its event share
// one list of salespeople.
export const proposalAnswered: Subscriber = async (job, db) => {
  const { entityId, decision, signerName } = job.payload as { entityId?: unknown; decision?: unknown; signerName?: unknown };
  if (typeof entityId !== "string" || (decision !== "signed" && decision !== "declined")) return [];
  const [found] = await db.select({ leadId: leads.id, eventName: leads.eventName, inquirer: leads.name, client: clients.name })
    .from(proposals)
    .innerJoin(leads, eq(leads.id, proposals.leadId))
    .leftJoin(clients, eq(clients.id, leads.clientId))
    .where(and(eq(proposals.id, entityId), isNull(proposals.archivedAt), isNull(leads.archivedAt)));
  if (!found) return [];
  const client = [found.client, signerName, found.inquirer].find((name): name is string => typeof name === "string" && name.trim() !== "");
  return (await leadSalespersonIdsOf(db, found.leadId)).map((userId) => ({
    userId,
    title: `Proposal ${decision}: ${leadTitle(found.eventName, found.inquirer)}`,
    body: `${client ?? "The client"} ${decision} the proposal.`,
    link: proposalPath(entityId),
  }));
};

// payment.recorded: the event's salespeople, except whoever recorded it. Nobody
// here recorded one that Square reports, so it leaves no one out.
export const paymentReceived: Subscriber = async (job, db) => {
  const { entityId } = job.payload as { entityId?: unknown };
  if (typeof entityId !== "string") return [];
  const [payment] = await db.select({ eventId: events.id, title: events.title, amountCents: payments.amountCents, method: payments.method, recordedBy: payments.createdBy })
    .from(payments)
    .innerJoin(events, eq(events.id, payments.eventId))
    .where(and(eq(payments.id, entityId), isNull(payments.archivedAt), isNull(events.archivedAt)));
  if (!payment) return [];
  return (await salespersonIdsOf(db, payment.eventId)).filter((userId) => userId !== payment.recordedBy).map((userId) => ({
    userId,
    title: `Payment received: ${payment.title}`,
    body: `${formatCents(payment.amountCents)} · ${paymentMethodLabels[payment.method]}`,
    link: `/events/${payment.eventId}?tab=payments`,
  }));
};
