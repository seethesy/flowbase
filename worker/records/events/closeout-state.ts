import { and, inArray, sql, type SQL } from "drizzle-orm";
import { allocatedEventStatuses } from "../../../shared/allocation";
import { eventCloseouts, events } from "../../db/schema";

// An event's returns are recorded by its closeout, not by its status: an event
// is Finished the night after its date, and is closed out whenever someone
// checks its items back in.
export const notClosedOut: SQL = sql`not exists (select 1 from ${eventCloseouts} where ${eventCloseouts.eventId} = ${events.id})`;

// The events stock is set aside for: a booked one, until it is closed out.
export const holdsStock = sql<boolean>`${and(inArray(events.status, [...allocatedEventStatuses]), notClosedOut)}`;
