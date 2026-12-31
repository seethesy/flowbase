// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";

const { sweeps, partial } = vi.hoisted(() => {
  const sweeps = {
    emitDueTaskEvents: vi.fn(async () => 0),
    emitDueSoonTaskEvents: vi.fn(async () => 0),
    emitAddendumReminders: vi.fn(async () => 0),
    emitPaymentReminders: vi.fn(async () => 0),
    scanProductionAlerts: vi.fn(async () => 0),
    scanSystemHealth: vi.fn(async () => undefined),
    recordCronCompletion: vi.fn(async () => undefined),
    scanCollectorHealth: vi.fn(async () => undefined),
    refreshUsage: vi.fn(async () => []),
    flushUsage: vi.fn(async () => 0),
    storeProviderMetrics: vi.fn(async () => true),
    sweepGoogleCalendars: vi.fn(async () => 0),
    runDueJobs: vi.fn(async () => ({ skipped: 0, claimed: 0, succeeded: 0, failed: 0, retried: 0 })),
    sendInquiryNotices: vi.fn(async () => 0),
    cleanupJobs: vi.fn(async () => ({})),
    cleanupAttachments: vi.fn(async () => ({})),
    sendScheduleNotices: vi.fn(async () => 0),
    runUsageRollup: vi.fn(async () => ({})),
    finishPastEvents: vi.fn(async () => 0),
    askForEventHours: vi.fn(async () => 0),
    sendHoursNotices: vi.fn(async () => 0),
  };
  // Keeps a module's other exports and swaps in the named sweeps.
  const partial = (names: (keyof typeof sweeps)[]) =>
    async (original: () => Promise<Record<string, unknown>>) => ({
      ...(await original()),
      ...Object.fromEntries(names.map((name) => [name, sweeps[name]])),
    });
  return { sweeps, partial };
});
vi.mock("../../worker/records/tasks/tasks", partial(["emitDueTaskEvents", "emitDueSoonTaskEvents"]));
vi.mock("../../worker/records/sales/contracts", partial(["emitAddendumReminders"]));
vi.mock("../../worker/records/sales/payments", partial(["emitPaymentReminders"]));
vi.mock("../../worker/records/events/production-alerts", partial(["scanProductionAlerts"]));
vi.mock("../../worker/records/settings/system-health", partial(["scanSystemHealth", "recordCronCompletion"]));
vi.mock("../../worker/records/home/collector-health", partial(["scanCollectorHealth"]));
vi.mock("../../worker/records/settings/usage", partial(["refreshUsage", "flushUsage", "storeProviderMetrics"]));
vi.mock("../../worker/records/events/google-calendar", partial(["sweepGoogleCalendars"]));
vi.mock("../../worker/records/events/finish-past", partial(["finishPastEvents"]));
vi.mock("../../worker/records/staff/event-hours", partial(["askForEventHours"]));
vi.mock("../../worker/records/staff/hours-notices", partial(["sendHoursNotices"]));
vi.mock("../../worker/jobs/queue", partial(["runDueJobs"]));
vi.mock("../../worker/jobs/cleanup", partial(["cleanupJobs"]));
vi.mock("../../worker/attachments/cleanup", partial(["cleanupAttachments"]));
vi.mock("../../worker/records/leads/inquiry-notices", partial(["sendInquiryNotices"]));
vi.mock("../../worker/records/staff/schedule", partial(["sendScheduleNotices"]));
vi.mock("../../worker/records/settings/app-usage", partial(["runUsageRollup"]));

import { JobRegistry } from "../../worker/jobs/queue";
import { runScheduledJobs } from "../../worker/jobs/cron";
import { CHECK_NAMES, nextRun, tickWork, type ScheduledRun } from "../../worker/jobs/scheduled-checks";

const env = { ASSETS: { fetch }, HYPERDRIVE: { connectionString: "postgres://unused" } };
const withDb: RunWithDb = (_env, run) => run({} as Db);
const at = (time: string) => Date.parse(`2026-11-24T${time}:00.000Z`);
const run = (options: Parameters<typeof runScheduledJobs>[2] = {}) =>
  runScheduledJobs(env, new JobRegistry(), { withDb, ...options });
const called = () => Object.fromEntries(Object.entries(sweeps).map(([name, fn]) => [name, fn.mock.calls.length > 0]));

beforeEach(() => {
  for (const fn of Object.values(sweeps)) fn.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

it("decides each tick's work from its scheduled time", () => {
  expect(tickWork(at("10:05"))).toEqual({ productionScan: false, hourly: false, nightly: false });
  expect(tickWork(at("10:15"))).toEqual({ productionScan: true, hourly: false, nightly: false });
  expect(tickWork(at("10:30"))).toEqual({ productionScan: true, hourly: false, nightly: false });
  expect(tickWork(at("10:00"))).toEqual({ productionScan: true, hourly: true, nightly: false });
  // A few seconds' jitter in the scheduled time doesn't move the tick.
  expect(tickWork(at("10:00") - 2_000)).toEqual({ productionScan: true, hourly: true, nightly: false });
  expect(tickWork(at("10:05"), true)).toEqual({ productionScan: true, hourly: true, nightly: true });
  expect(tickWork(undefined)).toEqual({ productionScan: true, hourly: true, nightly: true });
});

it("finishes past events only in the first hour of the New York day", async () => {
  // Midnight in New York is 05:00 UTC in winter and 04:00 in summer.
  expect(tickWork(at("05:00")).nightly).toBe(true);
  expect(tickWork(at("05:55")).nightly).toBe(true);
  expect(tickWork(at("04:55")).nightly).toBe(false);
  expect(tickWork(at("06:00")).nightly).toBe(false);
  expect(tickWork(Date.parse("2026-07-24T04:05:00.000Z")).nightly).toBe(true);
  expect(tickWork(Date.parse("2026-07-24T05:05:00.000Z")).nightly).toBe(false);
  await run({ scheduledTime: at("05:05") });
  expect(called()).toMatchObject({ finishPastEvents: true, emitPaymentReminders: false });
  sweeps.finishPastEvents.mockClear();
  await run({ scheduledTime: at("10:00") });
  expect(called()).toMatchObject({ finishPastEvents: false, emitPaymentReminders: true });
});

it("runs only the 5-minute sweeps at :05", async () => {
  await run({ scheduledTime: at("10:05") });
  expect(called()).toMatchObject({ emitDueTaskEvents: true, emitDueSoonTaskEvents: true, runDueJobs: true,
    sendInquiryNotices: true, sweepGoogleCalendars: true, sendScheduleNotices: true, scanProductionAlerts: false, emitAddendumReminders: false,
    emitPaymentReminders: false, scanCollectorHealth: false, refreshUsage: false, cleanupJobs: false,
    cleanupAttachments: false, runUsageRollup: false });
  // The isolate's pending counts are written at the end of every run.
  expect(sweeps.flushUsage).toHaveBeenCalledTimes(1);
});

it("adds the production scan at :15", async () => {
  await run({ scheduledTime: at("10:15") });
  expect(called()).toMatchObject({ runDueJobs: true, scanProductionAlerts: true, emitPaymentReminders: false,
    refreshUsage: false });
});

it("runs everything at :00, and on request", async () => {
  for (const options of [{ scheduledTime: at("10:00") }, { scheduledTime: at("10:05"), everything: true }]) {
    for (const fn of Object.values(sweeps)) fn.mockClear();
    await run(options);
    expect(called()).toMatchObject({ emitDueTaskEvents: true, runDueJobs: true, sweepGoogleCalendars: true,
      scanProductionAlerts: true, emitAddendumReminders: true, emitPaymentReminders: true,
      scanSystemHealth: true, recordCronCompletion: true,
      scanCollectorHealth: true, refreshUsage: true, cleanupJobs: true, cleanupAttachments: true,
      runUsageRollup: true, storeProviderMetrics: false });
  }
});

it("runs the job batch before any scan", async () => {
  await run({ scheduledTime: at("10:00") });
  const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];
  expect(order(sweeps.emitDueSoonTaskEvents)).toBeLessThan(order(sweeps.runDueJobs));
  // The jobs turn what came in into leads, which the inquiry notices then count.
  expect(order(sweeps.runDueJobs)).toBeLessThan(order(sweeps.sendInquiryNotices));
  expect(order(sweeps.runDueJobs)).toBeLessThan(order(sweeps.scanProductionAlerts));
  expect(order(sweeps.runDueJobs)).toBeLessThan(order(sweeps.emitPaymentReminders));
});

it("still runs the jobs and the other sweeps when a sweep throws", async () => {
  sweeps.emitDueTaskEvents.mockRejectedValueOnce(new Error("due sweep failed"));
  sweeps.scanProductionAlerts.mockRejectedValueOnce(new Error("scan failed"));
  const summary = await run({ scheduledTime: at("10:00") });
  expect(sweeps.runDueJobs).toHaveBeenCalledTimes(1);
  expect(sweeps.emitPaymentReminders).toHaveBeenCalledTimes(1);
  expect(sweeps.cleanupJobs).toHaveBeenCalledTimes(1);
  expect(summary).toMatchObject({ failedSweeps: ["tasks_due", "production_alerts"] });
});

it("gives every check but the health scan a plain name, and tells the scan how each one went once", async () => {
  sweeps.flushUsage.mockRejectedValueOnce(new Error("counts failed"));
  sweeps.finishPastEvents.mockImplementationOnce(async (...args: unknown[]) => {
    (args[3] as (error: unknown) => void)(new Error("one event failed"));
    return 2;
  });
  const summary = await run();
  expect(summary).toMatchObject({ eventsFinished: 2, failedSweeps: ["finish_past_events", "usage_flush"] });
  await runScheduledJobs({ ...env, CF_ANALYTICS_TOKEN: "token", CF_ACCOUNT_ID: "account" }, new JobRegistry(), { withDb });
  const scans = sweeps.scanSystemHealth.mock.calls.map((args) => (args as unknown as [Db, Date, ScheduledRun])[2]);
  const ran = new Set(scans.flatMap(({ checks }) => [...checks.keys()]));
  expect([...ran].sort()).toEqual(Object.keys(CHECK_NAMES).sort());
  for (const name of ran) expect(CHECK_NAMES[name], name).toMatch(/^[A-Z][A-Za-z ]+$/);
  // It ran twice, and failed the first time.
  expect(sweeps.flushUsage).toHaveBeenCalledTimes(2);
  expect(Object.fromEntries([...scans[0].checks].filter(([, error]) => error !== null)))
    .toEqual({ finish_past_events: "one event failed", usage_flush: "counts failed" });
});

it("doesn't record a run whose health scan failed as finished", async () => {
  sweeps.scanSystemHealth.mockRejectedValueOnce(new Error("scan failed"));
  expect(await run({ scheduledTime: at("10:05") })).toMatchObject({ failedSweeps: ["system_health"] });
  expect(sweeps.recordCronCompletion).not.toHaveBeenCalled();
});

it("knows when a run of each kind is due next", () => {
  const next = (kind: Parameters<typeof nextRun>[0], time: string) => nextRun(kind, new Date(at(time))).toISOString().slice(0, 16);
  expect(next("hourly", "10:00")).toBe("2026-11-24T11:00");
  expect(next("hourly", "10:59")).toBe("2026-11-24T11:00");
  expect(next("productionScan", "10:16")).toBe("2026-11-24T10:30");
  // The first hour of the New York day is 05:00 to 05:55 UTC here.
  expect(next("nightly", "05:01")).toBe("2026-11-24T05:05");
  expect(next("nightly", "05:55")).toBe("2026-11-25T05:00");
  expect(next("nightly", "12:00")).toBe("2026-11-25T05:00");
});

it("reads Cloudflare's figures hourly when the token is set, and counts nothing locally", async () => {
  await runScheduledJobs({ ...env, CF_ANALYTICS_TOKEN: "token", CF_ACCOUNT_ID: "account" }, new JobRegistry(),
    { withDb, scheduledTime: at("10:00") });
  expect(sweeps.storeProviderMetrics).toHaveBeenCalledTimes(1);
  expect(sweeps.flushUsage).not.toHaveBeenCalled();
  expect(sweeps.refreshUsage).toHaveBeenCalledWith(expect.anything(), expect.any(Date), { provider: true });
});

it("records the heartbeat after the health scan, and that after every check, on every tick", async () => {
  await run({ scheduledTime: at("10:05") });
  expect(sweeps.scanSystemHealth).toHaveBeenCalledTimes(1);
  expect(sweeps.recordCronCompletion).toHaveBeenCalledTimes(1);
  const scanned = sweeps.scanSystemHealth.mock.invocationCallOrder[0];
  expect(sweeps.recordCronCompletion.mock.invocationCallOrder[0]).toBeGreaterThan(scanned);
  const checks = Object.entries(sweeps).filter(([name]) => name !== "recordCronCompletion" && name !== "scanSystemHealth");
  expect(Math.max(...checks.flatMap(([, fn]) => fn.mock.invocationCallOrder))).toBeLessThan(scanned);
});
