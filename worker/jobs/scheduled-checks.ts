import { addLocalDays, businessTimeToUtc, businessToday, utcToBusinessTime } from "../../shared/time";

// The checks one cron run makes, by the name the logs use, with the plain name a
// System health notice gives them. The health scan, which reads how the others
// went, isn't one of them: when it fails, the run doesn't count as finished.
export const CHECK_NAMES = {
  tasks_due: "Due tasks",
  tasks_due_soon: "Tasks due soon",
  schedule_notices: "Schedule notices",
  jobs: "Background jobs",
  inquiry_notices: "New inquiry notices",
  google_calendar: "Google Calendar",
  finish_past_events: "Finishing past events",
  event_hours: "Asking for event hours",
  production_alerts: "Production alerts",
  addendum_reminders: "Addendum reminders",
  payment_reminders: "Payment reminders",
  hours_notices: "Hours due and hours to approve",
  collector_health: "Lead collector health",
  provider_usage: "Cloudflare usage",
  usage_flush: "Usage counts",
  usage: "Usage limits",
  cleanup: "Cleanup of old jobs and files",
  app_usage_rollup: "App usage totals",
} as const;
export type CheckName = keyof typeof CHECK_NAMES;

// Which checks a tick runs, from the tick's scheduled time, never the
// clock: every 5 minutes the due-task sweeps, the schedule notices, the job batch, the inquiry
// notices and the Google Calendar sweep; at :00, :15, :30 and :45 also the full production-alert scan
// and the hours cards of finished events; at :00 also reminders, collector health, usage, cleanup and the App analytics
// roll-up; during the first hour of the New York day also the events whose date
// has passed. Every sweep is
// state-based and idempotent, so a slower cadence only delays it. `everything`
// (tests, manual runs, and any run without a scheduled time) runs them all.
export type TickWork = { productionScan: boolean; hourly: boolean; nightly: boolean };
export type RunKind = keyof TickWork;
export const RUN_NAMES: Record<RunKind, string> = { productionScan: "Quarter-hourly", hourly: "Hourly", nightly: "Nightly" };
export const RUN_KINDS = Object.keys(RUN_NAMES) as RunKind[];

// The five-minute tick a run is for: the trigger fires a moment before or after it.
export const tickTime = (scheduledTime: number) => new Date(Math.round(scheduledTime / 60_000) * 60_000);
const isNight = (tick: Date) => utcToBusinessTime(tick).time.startsWith("00:");
export function tickWork(scheduledTime?: number, everything = false): TickWork {
  if (everything || scheduledTime === undefined || !Number.isFinite(scheduledTime))
    return { productionScan: true, hourly: true, nightly: true };
  const tick = tickTime(scheduledTime);
  const minute = tick.getUTCMinutes();
  return { productionScan: minute % 15 === 0, hourly: minute === 0, nightly: isNight(tick) };
}

// The next time a run of a kind is due after `at`.
export function nextRun(kind: RunKind, at: Date): Date {
  const minutes = { productionScan: 15, hourly: 60, nightly: 5 }[kind];
  const next = new Date((Math.floor(at.getTime() / (minutes * 60_000)) + 1) * minutes * 60_000);
  if (kind !== "nightly" || isNight(next)) return next;
  return businessTimeToUtc(addLocalDays(businessToday(next), 1), "00:00");
}

// How a run went, for the health scan at its end: each check that ran with what
// stopped it, or null when it succeeded.
export type ScheduledRun = { tick: Date; work: TickWork; checks: ReadonlyMap<CheckName, string | null> };
