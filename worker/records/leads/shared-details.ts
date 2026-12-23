import { and, eq, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { events, leads } from "../../db/schema";
import { emitDomainEvent } from "../../jobs/queue";
import { auditLead, leadSnapshot } from "./lead-audit";

// What a lead and its event hold together: one name, and the service style. A
// save of either writes the other in the same transaction, whatever the
// person's access to the other record, with an audit row on it. The caller has
// both rows locked (lead first, then event).

// A lead's save reaches its event. A name is the lead's as one name is shown
// (leadTitle), so an event always has one.
export async function writeSharedToEvent(tx: DbLike, actor: Actor, eventId: string, shared: { title?: string; foodServiceStyle?: string }): Promise<boolean> {
  const [event] = await tx.select({ title: events.title, foodServiceStyle: events.foodServiceStyle }).from(events).where(eq(events.id, eventId));
  if (!event) return false;
  const changes = {
    ...(shared.title !== undefined && shared.title !== event.title && { title: shared.title }),
    ...(shared.foodServiceStyle !== undefined && shared.foodServiceStyle !== event.foodServiceStyle && { foodServiceStyle: shared.foodServiceStyle }),
  };
  if (!Object.keys(changes).length) return false;
  const { eventSnapshot } = await import("../events/events");
  const before = await eventSnapshot(tx, eventId);
  await tx.update(events).set({ ...changes, updatedBy: actor.userId }).where(eq(events.id, eventId));
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
  return true;
}

// An event's new name is its lead's event name too.
export async function nameLeadAfterEvent(tx: DbLike, actor: Actor, leadId: string, title: string) {
  const [lead] = await tx.select({ eventName: leads.eventName }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.archivedAt)));
  if (!lead || lead.eventName === title) return;
  const before = await leadSnapshot(tx, leadId);
  await tx.update(leads).set({ eventName: title, updatedBy: actor.userId }).where(eq(leads.id, leadId));
  await auditLead(tx, actor, leadId, before);
  await emitDomainEvent(tx, { name: "lead.updated", entityId: leadId });
}
