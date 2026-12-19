import {
  MAX_ACTIVE_MS,
  MAX_USAGE_BATCH,
  screenErrorCodes,
  usageControlLabels,
  usageErrorCodePattern,
  type UsageControl,
  type UsageEventInput,
  type UsageRecordKind,
  type UsageScreenContext,
  type UsageStep,
} from "../../shared/app-usage";
import { IDLE_CUTOFF_MS } from "../../shared/time-tracking";

// App usage analytics in the browser: counts and timings only. The recorder
// takes a screen's route pattern and record (screenFor), the recording name
// of a pressed control, the name of a workflow step and an error's code. It
// has no way to take anything else: no page text, field value, key, pointer
// path, clipboard or audio reaches it.
//
// Events wait in memory and go out in batches of at most MAX_USAGE_BATCH,
// every FLUSH_MS and when the tab is hidden. A failed batch is tried once
// more and then dropped; nothing is kept on disk.

export const FLUSH_MS = 30_000;
// The same control pressed again on the same record within this long of the
// press before is one streak, reported as one repeat event with the presses.
export const REPEAT_WINDOW_MS = 10_000;
// Undo pressed this soon after a save, or a control pressed again this soon
// after its save was refused, is a repeated action.
export const UNDO_WINDOW_MS = 60_000;
export const RETRY_WINDOW_MS = 120_000;
// An error line within this long of an API error carries that error's code;
// the control pressed within CONTROL_WINDOW_MS before is the error's source.
const API_ERROR_WINDOW_MS = 5_000;
const CONTROL_WINDOW_MS = 15_000;
// The same error code twice within this long is one error shown.
const SAME_ERROR_MS = 1_000;
// Most events kept waiting; the oldest go first.
const MAX_WAITING = 1_000;

export type UsageRecord = { kind: UsageRecordKind; id: string } | null;
export type SendUsage = (events: UsageEventInput[], keepalive: boolean) => Promise<void>;
export class UsageSendError extends Error {
  constructor(readonly status: number) {
    super(`Usage report failed (${status}).`);
  }
}

type Segment = { context: UsageScreenContext; startedAt: number; endedAt: number };
type Streak = { name: UsageControl; record: string; screen: UsageScreenContext; count: number; lastAt: number };
type Batch = { events: UsageEventInput[]; retried: boolean };

const isControl = (name: string): name is UsageControl => Object.hasOwn(usageControlLabels, name);
const recordFields = (record: UsageRecord) => (record ? { recordKind: record.kind, recordId: record.id } : {});
const saves = (name: string) => name.endsWith(".save") || name.endsWith(".create");

export class UsageRecorder {
  private readonly now: () => number;
  private readonly send: SendUsage;
  // The screen on show right now, read when a press, step or error happens:
  // a page's first effects run before the shell has told setScreen.
  private readonly locate: (() => UsageScreenContext) | undefined;
  private idleCutoffMs = IDLE_CUTOFF_MS;
  private visible: boolean;
  private on = false;
  private stopped = false;
  private context: UsageScreenContext | null = null;
  private lastInputAt: number | null = null;
  private segment: Segment | null = null;
  private waiting: UsageEventInput[] = [];
  private retry: Batch | null = null;
  private sending = false;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private streak: Streak | null = null;
  private lastControl: { name: UsageControl; at: number } | null = null;
  private lastSave: number | null = null;
  private refused: { name: UsageControl; at: number } | null = null;
  private apiError: { code: string; at: number } | null = null;
  private lastError: { code: string; at: number } | null = null;

  constructor(options: { now: () => number; send: SendUsage; visible: boolean; locate?: () => UsageScreenContext }) {
    this.now = options.now;
    this.send = options.send;
    this.visible = options.visible;
    this.locate = options.locate;
  }

  private here() {
    return this.locate?.() ?? this.context;
  }

  // Collecting only while the company's collection is on and a secret is
  // set; turning it off forgets everything waiting.
  setCollecting(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (on) return;
    this.segment = null;
    this.streak = null;
    this.waiting = [];
    this.retry = null;
  }

  get collecting() {
    return this.on && !this.stopped;
  }

  setIdleCutoff(ms: number) {
    this.settle(this.now());
    this.idleCutoffMs = ms;
  }

  // ---- Active time: the time tracking idle rule ------------------------------------------------

  // A key or pointer press anywhere. Only its time is used.
  input() {
    const at = this.now();
    this.settle(at);
    if (!this.visible) return;
    this.lastInputAt = at;
    if (!this.segment) this.start(at);
  }

  setVisible(visible: boolean) {
    const at = this.now();
    this.settle(at);
    this.visible = visible;
    if (!visible) {
      this.close();
      this.lastInputAt = null;
    }
  }

  setScreen(context: UsageScreenContext) {
    const at = this.now();
    this.settle(at);
    if (this.context && this.context.screen === context.screen && this.context.record?.id === context.record?.id) return;
    this.close();
    this.endStreak();
    this.context = context;
    this.start(at);
  }

  private settle(at: number) {
    if (!this.segment || this.lastInputAt === null) return;
    const idleAt = this.lastInputAt + this.idleCutoffMs;
    this.segment.endedAt = Math.max(this.segment.endedAt, Math.min(at, idleAt));
    if (at >= idleAt) this.close();
  }

  private start(at: number) {
    if (!this.visible || !this.context || this.lastInputAt === null || at - this.lastInputAt >= this.idleCutoffMs) return;
    this.segment = { context: this.context, startedAt: at, endedAt: at };
  }

  // Reports the open stretch so far; with `keepOpen` it carries on from there.
  private close(keepOpen = false) {
    const segment = this.segment;
    this.segment = null;
    if (!segment) return;
    const durationMs = Math.min(Math.round(segment.endedAt - segment.startedAt), MAX_ACTIVE_MS);
    if (durationMs > 0)
      this.push({
        kind: "active",
        at: new Date(segment.startedAt).toISOString(),
        screen: segment.context.screen,
        durationMs,
        ...recordFields(segment.context.record),
      });
    if (keepOpen) this.segment = { ...segment, startedAt: segment.endedAt };
  }

  // ---- Clicks, steps and errors ----------------------------------------------------------------

  // A press on a control with a recording name, on the screen's record.
  click(name: string) {
    const screen = this.here();
    if (!isControl(name) || !screen) return;
    const at = this.now();
    const record = screen.record?.id ?? "";
    this.push({ kind: "click", at: new Date(at).toISOString(), screen: screen.screen, name, ...recordFields(screen.record) });
    const streak = this.streak;
    if (streak && streak.name === name && streak.record === record && at - streak.lastAt <= REPEAT_WINDOW_MS) {
      streak.count += 1;
      streak.lastAt = at;
    } else {
      this.endStreak();
      this.streak = { name, record, screen, count: 1, lastAt: at };
    }
    if (name === "undo" && this.lastSave !== null && at - this.lastSave <= UNDO_WINDOW_MS) this.repeat(name, 1, at, screen);
    if (this.refused && this.refused.name === name && at - this.refused.at <= RETRY_WINDOW_MS) {
      this.repeat(name, 1, at, screen);
      this.refused = null;
    }
    if (saves(name)) this.lastSave = at;
    this.lastControl = { name, at };
  }

  // A named point in a workflow, on its record.
  step(name: UsageStep, record: UsageRecord) {
    const screen = this.here();
    if (!screen) return;
    const at = this.now();
    this.push({ kind: "step", at: new Date(at).toISOString(), screen: screen.screen, name, ...recordFields(record) });
    if (name.endsWith(".saved") || name.endsWith(".created")) this.lastSave = at;
  }

  // The API answered with an error; an error line that shows next carries its code.
  apiFailed(code: string) {
    this.apiError = { code: usageErrorCodePattern.test(code) ? code : "REQUEST_FAILED", at: this.now() };
  }

  // The screen showed an error: a refused save, a form that would not save, or
  // a page that failed.
  errorShown(kind: "line" | "page" = "line") {
    const screen = this.here();
    if (!screen) return;
    const at = this.now();
    const recentApi = this.apiError && at - this.apiError.at <= API_ERROR_WINDOW_MS ? this.apiError.code : null;
    const code = kind === "page" ? screenErrorCodes.page : recentApi ?? screenErrorCodes.validation;
    if (this.lastError && this.lastError.code === code && at - this.lastError.at <= SAME_ERROR_MS) return;
    this.lastError = { code, at };
    const control = this.lastControl && at - this.lastControl.at <= CONTROL_WINDOW_MS ? this.lastControl.name : null;
    this.push({
      kind: "error",
      at: new Date(at).toISOString(),
      screen: screen.screen,
      errorCode: code,
      ...(control ? { name: control } : {}),
      ...recordFields(screen.record),
    });
    if (control) this.refused = { name: control, at };
  }

  private repeat(name: UsageControl, count: number, at: number, screen: UsageScreenContext) {
    this.push({ kind: "repeat", at: new Date(at).toISOString(), screen: screen.screen, name, count, ...recordFields(screen.record) });
  }

  private endStreak() {
    const streak = this.streak;
    this.streak = null;
    if (streak && streak.count > 1) this.repeat(streak.name, streak.count, streak.lastAt, streak.screen);
  }

  private push(event: UsageEventInput) {
    if (!this.collecting) return;
    this.waiting.push(event);
    if (this.waiting.length > MAX_WAITING) this.waiting.splice(0, this.waiting.length - MAX_WAITING);
  }

  // ---- Sending ---------------------------------------------------------------------------------

  // On a timer: ends an idle stretch and a finished streak, and sends what's due.
  tick() {
    const at = this.now();
    this.settle(at);
    if (this.streak && at - this.streak.lastAt > REPEAT_WINDOW_MS) this.endStreak();
    return this.flush(false);
  }

  // Sends one batch: the batch to retry first, else the oldest waiting events
  // and the open stretch so far. `now` (the tab is being hidden or closed)
  // skips the interval and ends the streak.
  async flush(now: boolean) {
    const at = this.now();
    if (!this.collecting || this.sending || (!now && at - this.lastSentAt < FLUSH_MS)) return;
    this.settle(at);
    if (now) this.endStreak();
    this.close(true);
    const batch = this.retry ?? { events: this.waiting.splice(0, MAX_USAGE_BATCH), retried: false };
    this.retry = null;
    if (!batch.events.length) return;
    this.lastSentAt = at;
    this.sending = true;
    try {
      await this.send(batch.events, now);
    } catch (error) {
      const status = error instanceof UsageSendError ? error.status : 0;
      // Signed out or not allowed: nothing more from this page.
      if (status === 401 || status === 403) this.stopped = true;
      else if (!batch.retried) this.retry = { events: batch.events, retried: true };
    } finally {
      this.sending = false;
    }
  }
}
