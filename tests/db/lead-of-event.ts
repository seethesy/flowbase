import { eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import { utcToBusinessTime } from "../../shared/time";
import { events, leads, proposals } from "../../worker/db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any test database, with or without a schema.
type TestDb = PgDatabase<PostgresJsQueryResultHKT, any, any>;

// The lead of an event a test wrote straight into the table: the event's own
// lead when it has one, else a new lead with the event's details at the
// matching status (Closing for Pending, Lost for Canceled, Closed otherwise),
// linked both ways. A proposal belongs to this lead.
export async function leadOfEvent(db: TestDb, eventId: string): Promise<string> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new Error(`No event ${eventId}`);
  if (event.leadId) return event.leadId;
  const [lead] = await db.insert(leads).values({
    channel: "app",
    eventName: event.title,
    eventType: event.eventType,
    eventDate: utcToBusinessTime(event.startsAt).date,
    startTime: utcToBusinessTime(event.startsAt).time,
    endTime: event.endsAt ? utcToBusinessTime(event.endsAt).time : null,
    venueId: event.venueId,
    guestCount: event.guestCount,
    location: event.address,
    name: event.contactName,
    email: event.contactEmail,
    phone: event.contactPhone,
    status: event.status === "pending" ? "closing" : event.status === "canceled" ? "lost" : "closed",
    assignedSalespersonId: event.assignedSalespersonId,
    clientId: event.clientId,
    pocContactId: event.pocContactId,
    receivedAt: event.receivedAt,
    eventId,
  }).returning({ id: leads.id });
  await db.update(events).set({ leadId: lead.id }).where(eq(events.id, eventId));
  return lead.id;
}

// The proposals of a record a test names by id, whether the id is a lead's or
// an event's (the proposals of the event's lead).
export const proposalsOfRecord = (id: string) =>
  sql`(${proposals.leadId} = ${id} or ${proposals.leadId} = (select e.lead_id from events e where e.id = ${id}))`;
