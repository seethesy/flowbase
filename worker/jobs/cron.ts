import { recordCronCompletion, scanSystemHealth } from "../records/settings/system-health";
import { registerInvoiceDocuments } from "../records/sales/invoice-documents";
import { registerSquareInvoices } from "../records/sales/square-invoices";
import type { Bindings } from "../bindings";
import { withDb } from "../db/client";
import type { RunWithDb } from "../hono";
import { registerIngestProcessing } from "../ingest/receipts";
import {
  registerNotifications,
  type NotificationOptions,
} from "../notifications/fanout";
import { registerInventoryPlanning } from "../records/inventory/allocations";
import { finishPastEvents } from "../records/events/finish-past";
import { registerPlanning } from "../records/events/planning";
import { registerRecipeCostChanges } from "../records/kitchen/recipes";
import { registerBeoDocuments } from "../records/beo/beo-documents";
import { emitDueSoonTaskEvents, emitDueTaskEvents } from "../records/tasks/tasks";
import { emitPaymentReminders } from "../records/sales/payments";
import { scanCollectorHealth } from "../records/home/collector-health";
import { flushUsage, providerMetricsConfigured, refreshUsage, storeProviderMetrics } from "../records/settings/usage";
import { cleanupAttachments } from "../attachments/cleanup";
import { runUsageRollup } from "../records/settings/app-usage";
import { cleanupJobs } from "./cleanup";
import { emitAddendumReminders } from "../records/sales/contracts";
import { scanProductionAlerts } from "../records/events/production-alerts";
import { sendInquiryNotices } from "../records/leads/inquiry-notices";
import { sendScheduleNotices } from "../records/staff/schedule";
import { askForEventHours } from "../records/staff/event-hours";
import { sendHoursNotices } from "../records/staff/hours-notices";
import { registerGoogleCalendar, sweepGoogleCalendars } from "../records/events/google-calendar";
import { registerClientEmailSending } from "../records/sales/client-emails";
import { JobRegistry, runDueJobs, type RunOptions } from "./queue";
import { withPolicyScope } from "../policy-scope";
import { tickTime, tickWork, type CheckName } from "./scheduled-checks";
import { describeError, errorFields } from "../errors";

// Every job handler the Worker knows. New handlers register here.
export function createJobRegistry(options: NotificationOptions = {}) {
  const registry = new JobRegistry();
  registerIngestProcessing(registry);
  registerRecipeCostChanges(registry);
  registerBeoDocuments(registry);
  registerInvoiceDocuments(registry);
  // Cancels Square invoices whose amount is no longer owed.
  registerSquareInvoices(registry);
  // Reservation conflicts and consumable allocations follow stock.
  registerInventoryPlanning(registry);
  // Start planning: one job per step.
  registerPlanning(registry);
  // Notifications: one subscriber per notification type, plus email.
  registerNotifications(registry, options);
  // Per-user Google Calendar copies.
  registerGoogleCalendar(registry);
  // Emails to clients: the tries after the first.
  registerClientEmailSending(registry);
  registry.register("production.scan", async (job, { db }) => {
    const payload = job.payload as { eventId?: string } | null;
    await scanProductionAlerts(db, new Date(), payload?.eventId);
  });
  return registry;
}

export type ScheduledOptions = RunOptions & {
  withDb?: RunWithDb;
  // The Cron Trigger's controller.scheduledTime (ms).
  scheduledTime?: number;
  everything?: boolean;
  // The Cloudflare Analytics read; global fetch by default.
  fetch?: typeof fetch;
};

// The single Cron Trigger (wrangler.jsonc). Queued jobs run right after the
// due-task sweeps, before any scan, and each sweep has its own try/catch so one
// failure never blocks the job batch or the other sweeps. A failed
// sweep is logged and runs again on its next tick; the health scan, which comes
// last, reports one that fails twice in a row. Only a run whose health scan
// succeeded is recorded as finished.
export async function runScheduledJobs(
  env: Bindings,
  registry: JobRegistry,
  options: ScheduledOptions = {},
) {
  if (!env.HYPERDRIVE) {
    console.log(
      JSON.stringify({ event: "jobs_skipped", reason: "database_not_configured" }),
    );
    return;
  }
  const run: RunWithDb = options.withDb ?? withDb;
  const work = tickWork(options.scheduledTime, options.everything);
  const summary = await run(env, async (db) => {
    const now = options.now?.() ?? new Date();
    const failedSweeps: string[] = [];
    const attempt = async <T>(name: string, task: () => Promise<T>, failed: (error: unknown) => void): Promise<T | undefined> => {
      try {
        // Each sweep binds its own permissions matrix and roles.
        return await withPolicyScope(task);
      } catch (error) {
        console.log(JSON.stringify({ event: "sweep_failed", sweep: name, ...errorFields(error) }));
        failed(error);
        return undefined;
      }
    };
    // How each check went. One that runs twice, or goes on after an error with one
    // of its records (it calls `failed`), counts once: as failed if any of it did.
    const checks = new Map<CheckName, string | null>();
    const sweep = <T>(name: CheckName, task: (failed: (error: unknown) => void) => Promise<T>) => {
      const failed = (error: unknown) => {
        if (typeof checks.get(name) === "string") return;
        failedSweeps.push(name);
        checks.set(name, describeError(error));
      };
      if (!checks.has(name)) checks.set(name, null);
      return attempt(name, () => task(failed), failed);
    };
    const tasksDue = await sweep("tasks_due", () => emitDueTaskEvents(db, now));
    const tasksDueSoon = await sweep("tasks_due_soon", () => emitDueSoonTaskEvents(db, now));
    // Staff whose roles have been quiet for 10 minutes hear about them.
    const scheduleNotices = await sweep("schedule_notices", () => sendScheduleNotices(db, now));
    const ran = await sweep("jobs", () => runDueJobs(db, registry, { ...options, env }));
    // After the jobs, which turn what came in into leads: one notice for the
    // inquiries that came in together.
    const inquiryNotices = await sweep("inquiry_notices", () => sendInquiryNotices(db, now));
    const googleSyncs = await sweep("google_calendar", () => sweepGoogleCalendars(db, now));
    // Booked events dated before today become Finished.
    const eventsFinished = work.nightly ? await sweep("finish_past_events", (failed) => finishPastEvents(db, now, undefined, failed)) : undefined;
    // Everyone who worked an event that has finished gets its hours to confirm.
    const hoursAsked = work.productionScan ? await sweep("event_hours", () => askForEventHours(db, now)) : undefined;
    const productionAlerts = work.productionScan
      ? await sweep("production_alerts", () => scanProductionAlerts(db, now)) : undefined;
    let hourly = {};
    const provider = providerMetricsConfigured(env);
    if (work.hourly) {
      const addendumsDue = await sweep("addendum_reminders", () => emitAddendumReminders(db, now));
      const paymentReminders = await sweep("payment_reminders", () => emitPaymentReminders(db, now));
      const hoursNotices = await sweep("hours_notices", () => sendHoursNotices(db, now));
      await sweep("collector_health", () => scanCollectorHealth(db, now));
      // Today's requests and queries from Cloudflare, or this isolate's estimate.
      if (provider) await sweep("provider_usage", () => storeProviderMetrics(db, env, now, options.fetch));
      else await sweep("usage_flush", () => flushUsage(db));
      await sweep("usage", () => refreshUsage(db, now, { provider, storageBucket: env.STORAGE_BUCKET }));
      // Housekeeping.
      const cleaned = await sweep("cleanup", async () => ({
        ...(await cleanupJobs(db, now)),
        ...(await cleanupAttachments(db, env, now)),
      }));
      // App analytics: daily totals and retention.
      const usage = await sweep("app_usage_rollup", () => runUsageRollup(db, now));
      hourly = { addendumsDue, paymentReminders, hoursNotices, ...cleaned, ...usage };
    }
    // Writes the isolate's pending counts on every run.
    if (!provider) await sweep("usage_flush", () => flushUsage(db));
    const tick = tickTime(options.scheduledTime ?? now.getTime());
    let scanned = true;
    await attempt("system_health", () => scanSystemHealth(db, now, { tick, work, checks }), () => {
      scanned = false;
      failedSweeps.push("system_health");
    });
    if (scanned) await recordCronCompletion(db, options.now?.() ?? new Date(), { tick, work });
    return { tasksDue, tasksDueSoon, scheduleNotices, inquiryNotices, googleSyncs, eventsFinished, hoursAsked, productionAlerts, ...hourly, ...ran,
      ...(failedSweeps.length ? { failedSweeps } : {}) };
  });
  console.log(JSON.stringify({ event: "jobs_run", ...work, ...summary }));
  return summary;
}
