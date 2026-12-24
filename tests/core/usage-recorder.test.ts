import { expect, it } from "vitest";
import type { UsageEventInput, UsageScreenContext } from "../../shared/app-usage";
import { FLUSH_MS, REPEAT_WINDOW_MS, UsageRecorder, UsageSendError } from "../../src/app/usage-recorder";

// The browser's usage recorder on a fake clock: what each press, step and
// error becomes, the idle rule, repeats and batching. Invented ids only.
const lead = "4c1d0000-0000-4000-8000-000000000001";
const leadScreen: UsageScreenContext = { screen: "/leads/:id", record: { kind: "lead", id: lead } };
const listScreen: UsageScreenContext = { screen: "/leads", record: null };

function setup({ fail = [] as number[] } = {}) {
  let now = Date.parse("2026-12-01T15:00:00.000Z");
  const sent: { events: UsageEventInput[]; keepalive: boolean }[] = [];
  const failures = [...fail];
  const recorder = new UsageRecorder({
    now: () => now,
    visible: true,
    send: async (events, keepalive) => {
      sent.push({ events, keepalive });
      const status = failures.shift();
      if (status !== undefined) throw new UsageSendError(status);
    },
  });
  recorder.setCollecting(true);
  recorder.setScreen(leadScreen);
  const advance = (ms: number) => { now += ms; };
  const sendNow = async () => { await recorder.flush(true); return sent.at(-1)?.events ?? []; };
  return { recorder, sent, advance, sendNow };
}

it("turns a press on a named control into one click with its name and the screen pattern", async () => {
  const { recorder, sendNow } = setup();
  recorder.click("proposal.send");
  expect(await sendNow()).toEqual([
    { kind: "click", at: "2026-12-01T15:00:00.000Z", screen: "/leads/:id", name: "proposal.send", recordKind: "lead", recordId: lead },
  ]);
});

it("ignores names outside the list", async () => {
  const { recorder, sent } = setup();
  recorder.click("Save Changes");
  recorder.click("");
  await recorder.flush(true);
  expect(sent).toEqual([]);
});

it("records nothing and sends nothing while collection is off", async () => {
  const { recorder, sent, advance } = setup();
  recorder.setCollecting(false);
  recorder.input();
  advance(30_000);
  recorder.click("lead.new");
  recorder.step("lead.created", { kind: "lead", id: lead });
  recorder.errorShown();
  advance(FLUSH_MS);
  await recorder.tick();
  await recorder.flush(true);
  expect(sent).toEqual([]);
});

it("counts active time only up to the idle cutoff after the last input", async () => {
  const { recorder, advance, sendNow } = setup();
  recorder.setIdleCutoff(5 * 60_000);
  recorder.input();
  advance(2 * 60_000);
  recorder.input();
  // Ten minutes with no input: time stops five minutes after the last one.
  advance(10 * 60_000);
  await recorder.tick();
  const events = await sendNow();
  expect(events).toEqual([expect.objectContaining({ kind: "active", screen: "/leads/:id", durationMs: 7 * 60_000, recordKind: "lead" })]);
});

it("stops active time while the tab is hidden and splits it by screen", async () => {
  const { recorder, advance, sendNow } = setup();
  recorder.input();
  advance(20_000);
  recorder.setScreen(listScreen);
  advance(10_000);
  recorder.setVisible(false);
  advance(60_000);
  const events = await sendNow();
  expect(events.map((event) => [event.screen, event.kind === "active" ? event.durationMs : null])).toEqual([
    ["/leads/:id", 20_000],
    ["/leads", 10_000],
  ]);
});

it("reports three presses of one control on one record as one repeat", async () => {
  const { recorder, advance, sendNow } = setup();
  for (let i = 0; i < 3; i++) {
    recorder.click("beo.save");
    advance(2_000);
  }
  advance(REPEAT_WINDOW_MS + 1);
  await recorder.tick();
  const events = await sendNow();
  expect(events.filter((event) => event.kind === "click")).toHaveLength(3);
  expect(events.filter((event) => event.kind === "repeat")).toEqual([
    expect.objectContaining({ kind: "repeat", name: "beo.save", count: 3, recordId: lead }),
  ]);
});

it("does not count presses far apart, or on different records, as repeats", async () => {
  const { recorder, advance, sendNow } = setup();
  recorder.click("beo.save");
  advance(REPEAT_WINDOW_MS + 1);
  recorder.click("beo.save");
  recorder.setScreen({ screen: "/leads/:id", record: { kind: "lead", id: lead.replace("0001", "0002") } });
  recorder.click("beo.save");
  const events = await sendNow();
  expect(events.filter((event) => event.kind === "repeat")).toEqual([]);
});

it("counts an undo straight after a save, and a retry after a refused save", async () => {
  const { recorder, advance, sendNow } = setup();
  recorder.click("task.save");
  advance(5_000);
  recorder.click("undo");
  advance(20_000);
  recorder.click("proposal.send");
  recorder.apiFailed("VALIDATION_FAILED");
  recorder.errorShown();
  advance(20_000);
  recorder.click("proposal.send");
  const events = await sendNow();
  expect(events.filter((event) => event.kind === "repeat").map((event) => event.kind === "repeat" && [event.name, event.count])).toEqual([
    ["undo", 1],
    ["proposal.send", 1],
  ]);
});

it("reports a refused save as one error with the API's code and the control, never a message", async () => {
  const { recorder, advance, sendNow } = setup();
  recorder.click("lead.save");
  recorder.apiFailed("VALIDATION_FAILED");
  advance(200);
  recorder.errorShown();
  recorder.errorShown();
  advance(10_000);
  recorder.errorShown();
  recorder.errorShown("page");
  const errors = (await sendNow()).filter((event) => event.kind === "error");
  expect(errors).toEqual([
    expect.objectContaining({ errorCode: "VALIDATION_FAILED", name: "lead.save" }),
    expect.objectContaining({ errorCode: "FORM_BLOCKED", name: "lead.save" }),
    expect.objectContaining({ errorCode: "PAGE_ERROR", name: "lead.save" }),
  ]);
  for (const error of errors) expect(Object.keys(error).sort()).toEqual(["at", "errorCode", "kind", "name", "recordId", "recordKind", "screen"]);
});

it("sends every 30 seconds at most, in batches of 200, and on hide at once", async () => {
  const { recorder, sent, advance } = setup();
  // Two controls in turn, so no press repeats the one before.
  for (let i = 0; i < 250; i++) recorder.click(i % 2 ? "lead.new" : "task.new");
  await recorder.tick();
  expect(sent.map((batch) => batch.events.length)).toEqual([200]);
  advance(10_000);
  await recorder.tick();
  expect(sent).toHaveLength(1);
  advance(FLUSH_MS);
  await recorder.tick();
  expect(sent.map((batch) => batch.events.length)).toEqual([200, 50]);
  recorder.click("lead.new");
  await recorder.flush(true);
  expect(sent.at(-1)).toMatchObject({ keepalive: true, events: [expect.objectContaining({ kind: "click" })] });
});

it("tries a failed batch once more, then drops it; stops when signed out", async () => {
  const { recorder, sent, advance } = setup({ fail: [503, 503, 401] });
  recorder.click("lead.new");
  await recorder.flush(true);
  advance(FLUSH_MS);
  await recorder.flush(true);
  expect(sent.map((batch) => batch.events.length)).toEqual([1, 1]);
  // Dropped: the next batch carries only what came after.
  recorder.click("task.new");
  await recorder.flush(true);
  expect(sent.at(-1)?.events).toEqual([expect.objectContaining({ name: "task.new" })]);
  recorder.click("task.new");
  await recorder.flush(true);
  expect(sent).toHaveLength(3);
});
