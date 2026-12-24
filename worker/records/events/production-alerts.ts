import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { eventsHeadingStatuses } from "../../../shared/leads";
import { productionPath } from "../../../shared/production";
import type { DbLike } from "../../db/client";
import { beos, eventCloseouts, eventShifts, eventStaffSlots, events, jobs, paymentScheduleItems, payments, truckAssignments, users } from "../../db/schema";
import { emitDomainEvent } from "../../jobs/queue";
import { getSettings } from "../settings/settings";
import { getProductionLists } from "./production";

const scanner: Actor = { userId: "00000000-0000-4000-8000-000000000000", role: "admin" };

// Events per batch of set-based queries.
export const SCAN_BATCH_SIZE = 25;

// How many days before its date an event with no BEO raises an alert.
const BEO_MISSING_DAYS = 3;

type Emission = { key: string; name: string; entityId: string; data: Record<string, unknown> };

// Called by cron and by the production.scan job. Job keys include the source
// situation and stage, so a repeated scan cannot send the same alert twice.
// Events load in batches of SCAN_BATCH_SIZE with set-based queries keyed by
// event id, and the alerts a batch already raised are read in one query, so a
// quiet scan costs a fixed number of queries per batch.
export async function scanProductionAlerts(db: DbLike, now = new Date(), onlyEventId?: string) {
  const today = utcToBusinessTime(now).date;
  const settings = await getSettings(db);
  const end = businessTimeToUtc(addLocalDays(today, 30), "00:00");
  const candidates = onlyEventId ? await db.select().from(events).where(and(eq(events.id, onlyEventId), isNull(events.archivedAt)))
    // Only events the Events heading shows.
    : await db.select().from(events).where(and(isNull(events.archivedAt), inArray(events.status, [...eventsHeadingStatuses]), gte(events.startsAt, businessTimeToUtc(addLocalDays(today, -1), "00:00")), lt(events.startsAt, end)));
  const active = await needingAttention(db, candidates, today);
  if (!active.length) return 0;
  const managers = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "sales_manager"), eq(users.status, "active"), isNull(users.archivedAt)));
  let count = 0;
  for (let index = 0; index < active.length; index += SCAN_BATCH_SIZE)
    count += await scanBatch(db, now, today, settings, managers.map((row) => row.id), active.slice(index, index + SCAN_BATCH_SIZE));
  return count;
}

// An event raises alerts until it is closed out. One is Finished the night
// after its date, so a Finished event still raises them the day after, while
// what went out comes back; an older one is over.
async function needingAttention(db: DbLike, rows: (typeof events.$inferSelect)[], today: string) {
  const open = rows.filter((event) => event.status !== "canceled" &&
    (event.status !== "finished" || utcToBusinessTime(event.startsAt).date === addLocalDays(today, -1)));
  if (!open.length) return [];
  const closed = await db.select({ eventId: eventCloseouts.eventId }).from(eventCloseouts)
    .where(inArray(eventCloseouts.eventId, open.map((event) => event.id)));
  const closedIds = new Set(closed.map((row) => row.eventId));
  return open.filter((event) => !closedIds.has(event.id));
}

async function scanBatch(db: DbLike, now: Date, today: string,
  { defaults, company: { crmName } }: Awaited<ReturnType<typeof getSettings>>, managerIds: string[],
  batch: (typeof events.$inferSelect)[]) {
  const ids = batch.map((event) => event.id);
  const tomorrow = batch.filter((event) => utcToBusinessTime(event.startsAt).date === addLocalDays(today, 1)).map((event) => event.id);
  const [lists, beoRows, scheduledRows, paidRows, slotRows, assignmentRows] = await Promise.all([
    getProductionLists(db, scanner, ids, now),
    db.select({ eventId: beos.eventId }).from(beos).where(and(inArray(beos.eventId, ids), isNull(beos.archivedAt))),
    db.select({ eventId: paymentScheduleItems.eventId, amount: paymentScheduleItems.amountCents }).from(paymentScheduleItems)
      .where(and(inArray(paymentScheduleItems.eventId, ids), isNull(paymentScheduleItems.archivedAt))),
    db.select({ eventId: payments.eventId, amount: payments.amountCents }).from(payments)
      .where(and(inArray(payments.eventId, ids), isNull(payments.archivedAt))),
    tomorrow.length ? db.select({ eventId: eventShifts.eventId, userId: eventStaffSlots.assigneeId }).from(eventStaffSlots)
      .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
      .where(and(inArray(eventShifts.eventId, tomorrow), isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt))) : [],
    tomorrow.length ? db.select({ eventId: truckAssignments.eventId, driverId: truckAssignments.driverId, loaderIds: truckAssignments.loaderIds })
      .from(truckAssignments).where(and(inArray(truckAssignments.eventId, tomorrow), isNull(truckAssignments.archivedAt))) : [],
  ]);
  // First pass: every alert the batch would raise, in the order it raised them.
  const emissions: Emission[] = [];
  const escalations: { event: typeof events.$inferSelect; initialKey: string; urgent: boolean; title: string; signature: string; firstAt: Date }[] = [];
  const alertData = (title: string, eventTitle: string, eventId: string) =>
    ({ title, body: `${eventTitle} needs attention.`, link: `/events/${eventId}`, observedAt: now.toISOString() });
  for (const event of batch) {
    const list = lists.get(event.id);
    if (!list) continue;
    const ids = [event.productionLeadId, ...event.assistantLeadIds].filter((id): id is string => Boolean(id));
    const initial = ids.length ? [...new Set(ids)] : managerIds;
    const eventDate = utcToBusinessTime(event.startsAt).date;
    if (list.items.length && eventDate <= addLocalDays(today, 14)) {
      // The list is on the Production page, from today on, for managers and the
      // Production Lead (getProductionOverview). Everyone else, and the day
      // after the event, gets the Operations page, with its tasks.
      const opensList = eventDate < today ? []
        : [...new Set([event.productionLeadId, ...managerIds])].filter((id): id is string => Boolean(id));
      const digest = (recipientIds: string[], link: string, key = "") => {
        if (recipientIds.length) emissions.push({ key: `production:list:${event.id}:${today}${key}`, name: "production.alert_raised", entityId: event.id,
          data: { recipientIds, title: `Production list: ${event.title}`, body: `${list.percent}% complete · ${list.complete} of ${list.total} items ready.`, link } });
      };
      digest(opensList, productionPath(event.id, eventDate, today));
      digest([...new Set([...ids, ...managerIds])].filter((id) => !opensList.includes(id)), `/events/${event.id}/operations`, ":operations");
    }
    const open = list.items.filter((item) => !item.complete && (
      item.type === "readiness" || item.type === "shortage" || item.type === "staff" || item.type === "truck" ||
      item.type === "kitchen" || (item.type === "task" && (item.assignedUserIds.length === 0 || new Date(item.due) < now)) ||
      ((item.type === "pull" || item.type === "order" || item.type === "setup") && new Date(item.due) < now)
    ));
    for (const item of open) {
      const overdue = item.type === "task" && new Date(item.due) < now;
      const urgent = overdue || item.type === "shortage";
      const signature = `${item.id}:${item.title}:${item.due}`;
      const initialKey = `production:${event.id}:${signature}:initial`;
      if (initial.length) emissions.push({ key: initialKey, name: urgent ? "production.urgent_raised" : "production.alert_raised",
        entityId: event.id, data: { recipientIds: initial, ...alertData(item.title, event.title, event.id) } });
      if (overdue) escalations.push({ event, initialKey, urgent, title: item.title, signature, firstAt: new Date(item.due) });
    }
    if (eventDate <= addLocalDays(today, BEO_MISSING_DAYS) && !beoRows.some((row) => row.eventId === event.id))
      emissions.push({ key: `production:beo:${event.id}:${eventDate}:missing`, name: "production.alert_raised", entityId: event.id,
        data: { recipientIds: initial, title: `BEO missing: ${event.title}`, body: "Create the BEO before the event.", link: `/events/${event.id}` } });
    if (eventDate <= addLocalDays(today, defaults.balanceWarningDays)) {
      const scheduled = scheduledRows.filter((row) => row.eventId === event.id);
      const paid = paidRows.filter((row) => row.eventId === event.id);
      const balance = scheduled.reduce((sum, row) => sum + row.amount, 0) - paid.reduce((sum, row) => sum + row.amount, 0);
      if (balance > 0 && scheduled.length)
        emissions.push({ key: `production:balance:${event.id}:${balance}:${eventDate}`, name: "production.urgent_raised", entityId: event.id,
          data: { recipientIds: initial, title: `Unpaid balance: ${event.title}`, body: "A payment remains outstanding near the event.", link: `/events/${event.id}` } });
    }
    if (eventDate === addLocalDays(today, 1)) {
      const staff = [...new Set([...ids, ...slotRows.filter((row) => row.eventId === event.id).map((row) => row.userId),
        ...assignmentRows.filter((row) => row.eventId === event.id).flatMap((row) => [row.driverId, ...row.loaderIds])]
        .filter((id): id is string => Boolean(id)))];
      for (const userId of staff)
        emissions.push({ key: `offline:${event.id}:${eventDate}:${userId}`, name: "event.offline_reminder", entityId: event.id,
          data: { recipientIds: [userId], title: `Open ${event.title} in ${crmName} today`,
            body: "On its BEO, choose Make available offline to read it without a signal.", link: `/events/${event.id}` } });
    }
  }
  const escalationKey = (row: typeof escalations[number]) => `production:${row.event.id}:${row.signature}:escalated`;
  const keys = [...new Set([...emissions.map((row) => row.key), ...escalations.flatMap((row) => [row.initialKey, escalationKey(row)])])];
  if (!keys.length) return 0;
  // Alerts already raised: one query for the batch. Their insert would be a no-op.
  const existing = new Map((await db.select({ key: jobs.idempotencyKey, payload: jobs.payload, createdAt: jobs.createdAt })
    .from(jobs).where(inArray(jobs.idempotencyKey, keys))).map((row) => [row.key, row]));
  let count = 0;
  const emit = async (emission: Emission) => {
    if (existing.has(emission.key)) return undefined;
    const job = await emitDomainEvent(db, { name: emission.name, entityId: emission.entityId, data: emission.data,
      idempotencyKey: emission.key });
    if (job) {
      count++;
      existing.set(emission.key, { key: emission.key, payload: job.payload, createdAt: job.createdAt });
    }
    return job;
  };
  for (const emission of emissions) await emit(emission);
  for (const row of escalations) {
    // The first alert's time, from the job (created now or before).
    const stored = existing.get(row.initialKey);
    const payload = stored?.payload as { observedAt?: string } | null | undefined;
    const observedAt = payload?.observedAt ? new Date(payload.observedAt) : stored?.createdAt ?? row.firstAt;
    if (stored && managerIds.length && now.getTime() >= observedAt.getTime() + defaults.productionEscalationHours * 60 * 60_000)
      await emit({ key: escalationKey(row), name: row.urgent ? "production.urgent_raised" : "production.alert_raised",
        entityId: row.event.id, data: { recipientIds: managerIds, ...alertData(`Escalated: ${row.title}`, row.event.title, row.event.id) } });
  }
  return count;
}
