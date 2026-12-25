import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { businessToday, businessTimeToUtc } from "../../../shared/time";
import type { Db } from "../../db/client";
import { events } from "../../db/schema";
import { advanceEventStatus, lockEvent } from "./events";
import { errorFields } from "../../errors";

// The nightly step that finishes booked events: every Confirmed event
// (an internal one too) dated before today in New York moves to
// Finished, as a person's change would, recorded as made by Flowbase. A
// Pending event waits for a person, a Canceled one is left alone, and an event
// whose date is still to be decided has no date to pass.

export const PAST_EVENT_REASON = "Event date passed";
// Events finished per run, to stay in the cron's CPU budget. The step runs
// every 5 minutes for an hour a night, so a backlog clears over a few runs.
export const FINISH_BATCH = 10;

// `failed` hears of each event that couldn't be finished.
export async function finishPastEvents(
  db: Db, now = new Date(), limit = FINISH_BATCH, failed: (error: unknown) => void = () => {},
): Promise<number> {
  const today = businessTimeToUtc(businessToday(now), "00:00");
  const past = and(eq(events.status, "preparation"), eq(events.dateTbd, false), isNull(events.archivedAt), lt(events.startsAt, today));
  // Newest first, so an event that can't be finished never holds up last night's.
  const due = await db.select({ id: events.id }).from(events).where(past).orderBy(desc(events.startsAt), desc(events.id)).limit(limit);
  let finished = 0;
  for (const { id } of due) {
    // Each event on its own: one that fails is logged, tried again the next
    // night, and doesn't stop the others.
    try {
      const moved = await db.transaction(async (tx) => {
        await lockEvent(tx, id);
        // Someone may have changed it since it was listed.
        const [still] = await tx.select({ id: events.id }).from(events).where(and(eq(events.id, id), past));
        if (!still) return false;
        await advanceEventStatus(tx, id, "finished", PAST_EVENT_REASON);
        return true;
      });
      if (moved) finished += 1;
    } catch (error) {
      console.log(JSON.stringify({ event: "event_finish_failed", eventId: id, ...errorFields(error) }));
      failed(error);
    }
  }
  return finished;
}
