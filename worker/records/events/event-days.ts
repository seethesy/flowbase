import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { daysBetween } from "../../../shared/sub-rentals";
import { addLocalDays, businessTimeToUtc, isBusinessTime, utcToBusinessTime } from "../../../shared/time";
import { writeAuditMany } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { eventShifts, eventTimelineEntries } from "../../db/schema";

// An event's staffing days and timeline entries keep their distance from its
// date: a save that moves the event moves them by as many days, so a setup day
// the day before stays the day before. Every save that writes the event's date
// calls moveEventDays in its own transaction, with the start the event had and
// the one it has now.

// The same New York clock time `days` later. A time the clocks skip that night
// (2:30 AM when they spring forward) is as long after midnight as ever, which
// the clock then shows an hour on.
function sameClock(instant: Date, days: number) {
  const { date, time } = utcToBusinessTime(instant);
  const day = addLocalDays(date, days);
  if (isBusinessTime(day, time)) return businessTimeToUtc(day, time);
  const [hour, minute] = time.split(":").map(Number);
  return new Date(businessTimeToUtc(day, "00:00").getTime() + (hour * 60 + minute) * 60_000);
}

type Times = { startsAt: Date; endsAt: Date };
// Start and end each keep their clock time; where a clock change would put the
// end at or before the start, the end keeps the length instead.
export function movedByDays({ startsAt, endsAt }: Times, days: number): Times {
  const start = sameClock(startsAt, days);
  const end = sameClock(endsAt, days);
  return { startsAt: start, endsAt: end > start ? end : new Date(start.getTime() + endsAt.getTime() - startsAt.getTime()) };
}

// Removed days and entries stay where they were. The people on a moved day keep
// their roles, and the schedule notice sweep tells them the new date.
export async function moveEventDays(tx: DbLike, actor: Actor, eventId: string, from: Date, to: Date) {
  const days = daysBetween(utcToBusinessTime(from).date, utcToBusinessTime(to).date);
  if (!days) return;
  await moveRows(tx, actor, eventId, days, { table: eventShifts, entityType: "event_shift" });
  await moveRows(tx, actor, eventId, days, { table: eventTimelineEntries, entityType: "event_timeline_entry" });
}

const logged = ({ startsAt, endsAt }: Times) => ({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });

async function moveRows(tx: DbLike, actor: Actor, eventId: string, days: number, { table, entityType }:
  | { table: typeof eventShifts; entityType: "event_shift" }
  | { table: typeof eventTimelineEntries; entityType: "event_timeline_entry" }) {
  const rows = await tx.select({ id: table.id, startsAt: table.startsAt, endsAt: table.endsAt }).from(table)
    .where(and(eq(table.eventId, eventId), isNull(table.archivedAt))).for("update");
  if (!rows.length) return;
  const moves = rows.map((row) => ({ id: row.id, before: logged(row), after: logged(movedByDays(row, days)) }));
  const values = sql.join(moves.map(({ id, after }) => sql`(${id}::uuid, ${after.startsAt}::timestamptz, ${after.endsAt}::timestamptz)`), sql`, `);
  await tx.update(table)
    .set({ startsAt: sql`moved.starts_at`, endsAt: sql`moved.ends_at`, updatedBy: actor.userId })
    .from(sql`(values ${values}) as moved (id, starts_at, ends_at)`)
    .where(eq(table.id, sql`moved.id`));
  await writeAuditMany(tx, actor, moves.map(({ id, before, after }) => ({ entityType, entityId: id, action: "update", before, after })));
}
