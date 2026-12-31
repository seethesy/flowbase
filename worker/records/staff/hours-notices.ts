import { and, inArray } from "drizzle-orm";
import { periodLabel, previousPeriod } from "../../../shared/pay-periods";
import { utcToBusinessTime } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { hoursEntries } from "../../db/schema";
import { deliverNow } from "../../notifications/fanout";
import { bindPolicy, loadMatrix } from "../settings/permissions";
import { cardInScope, openCards } from "./event-hours";
import { approversWaiting } from "./hours-approvals";
import { inScope, loadRows } from "./hours-rows";
import { loadPositions } from "./pay-rates";
import { loadSchedule, periodScope } from "./pay-schedule";

// The two notices about hours that go by the clock, once an hour in the daytime:
// hours are due today, and hours wait for an approver. Each reaches a person
// once a day at most.
const FIRST_HOUR = 8;
const LAST_HOUR = 22;

// Periods can be due weeks after they end.
const PERIODS_BACK = 6;
async function dueToday(db: DbLike, today: string) {
  const versions = await loadSchedule(db);
  const current = await periodScope(db, today, today);
  let period = current?.period ?? null;
  for (let back = 0; period && back <= PERIODS_BACK; back += 1, period = previousPeriod(versions, period))
    if (period.dueDate === today) {
      const scope = await periodScope(db, period.start, today);
      return scope && !scope.approved ? scope : null;
    }
  return null;
}

// Tells everyone with hours they haven't sent, or an event they haven't
// confirmed, in the period whose hours are due today.
export async function sendHoursDue(db: Db, today: string, now: Date): Promise<number> {
  const scope = await dueToday(db, today);
  if (!scope) return 0;
  const rows = await loadRows(db, and(inScope(scope), inArray(hoursEntries.status, ["not_submitted", "sent_back"])), 5000);
  const cards = (await openCards(db, await loadPositions(db))).filter((card) => cardInScope(scope, card));
  const people = new Set([...rows.map(({ row }) => row.userId), ...cards.map(({ card }) => card.userId)].filter((id): id is string => id !== null));
  for (const userId of people)
    await db.transaction((tx) => deliverNow(tx, "hours_due", `hours.due:${scope.period.start}:${userId}`, [{
      userId, title: "Hours Are Due Today", body: `You have hours for ${periodLabel(scope.period)} you haven't sent yet.`,
      link: `/compensation/hours?period=${scope.period.start}`,
    }], now));
  return people.size;
}

export async function sendHoursWaiting(db: Db, today: string, now: Date): Promise<number> {
  await bindPolicy(() => loadMatrix(db));
  const waiting = await approversWaiting(db);
  for (const { userId, count } of waiting)
    await db.transaction((tx) => deliverNow(tx, "hours_waiting", `hours.waiting:${userId}:${today}`, [{
      userId, title: "Hours to Approve", body: count === 1 ? "1 line of hours waits for you." : `${count} lines of hours wait for you.`, link: "/compensation/hours",
    }], now));
  return waiting.length;
}

export async function sendHoursNotices(db: Db, now = new Date()): Promise<{ due: number; waiting: number } | undefined> {
  const { date, time } = utcToBusinessTime(now);
  const hour = Number(time.slice(0, 2));
  if (hour < FIRST_HOUR || hour >= LAST_HOUR) return undefined;
  return { due: await sendHoursDue(db, date, now), waiting: await sendHoursWaiting(db, date, now) };
}
