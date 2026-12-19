// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import { CATERING_HINT, TEST_TRANSCRIPT, WORKERS_AI_WHISPER, toBase64 } from "../../worker/records/home/transcription";
import type { Actor } from "../../shared/access";
import { CLIP_MAX_BYTES, TRANSCRIBE_PER_DAY, TRANSCRIBE_PER_MINUTE } from "../../shared/transcription";
import { fakeDb } from "./fake-db";

// Speech to text for Dictate. The engine is a mocked AI binding; no request
// leaves the test. Invented speech only.
const actor: Actor = { userId: "69600000-0000-4000-8000-000000000002", role: "staff" };
const SPOKEN = "Order two extra chafing dishes for the garden reception.";

// A recorded clip's first bytes: WebM's EBML header, MP4's ftyp box.
const webm = (size = 2048) => {
  const bytes = new Uint8Array(size);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
  return bytes;
};
const mp4 = (size = 2048) => {
  const bytes = new Uint8Array(size);
  bytes.set([0, 0, 0, 0x20, ...new TextEncoder().encode("ftyp")]);
  return bytes;
};

let ai: { run: ReturnType<typeof vi.fn> };
let logged: string[];
beforeEach(() => {
  ai = { run: vi.fn(async () => ({ text: ` ${SPOKEN} `, transcription_info: { duration: 9.6 } })) };
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    });
});
afterEach(() => vi.restoreAllMocks());

function setup({ recent = { minute: 0, day: 0 }, env = {} as Record<string, unknown>, signedIn = true } = {}) {
  const fake = fakeDb({ transcription_usage: [recent] });
  const app = createApp({ withDb: fake.withDb, resolveActor: async () => (signedIn ? actor : null) });
  const send = (body: Uint8Array, { type = "audio/webm;codecs=opus", seconds = "10" } = {}) =>
    app.request(`/api/transcribe?seconds=${seconds}`, {
      method: "POST",
      headers: { "Content-Type": type },
      body: body as unknown as BodyInit,
    }, { ASSETS: { fetch }, AI: ai, ...env });
  return { fake, send };
}

it("turns a 10-second clip into its text and length", async () => {
  const { send } = setup();
  const clip = webm();
  const response = await send(clip);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: SPOKEN, seconds: 9.6 });
  // Whisper through the AI binding: English, the catering hint, voice-activity filtering.
  expect(ai.run).toHaveBeenCalledWith(WORKERS_AI_WHISPER, {
    audio: toBase64(clip),
    task: "transcribe",
    language: "en",
    vad_filter: true,
    initial_prompt: CATERING_HINT,
  });
});

it("accepts MP4 audio from Safari", async () => {
  const { send } = setup();
  const response = await send(mp4(), { type: "audio/mp4" });
  expect(response.status).toBe(200);
});

it("refuses a clip over 60 seconds, one over the size cap and other file types, each with its own code, without calling the engine", async () => {
  const { send } = setup();
  const long = await send(webm(), { seconds: "75" });
  expect(long.status).toBe(413);
  expect((await long.json()).error.code).toBe("CLIP_TOO_LONG");
  const large = await send(webm(CLIP_MAX_BYTES + 1));
  expect(large.status).toBe(413);
  expect((await large.json()).error.code).toBe("CLIP_TOO_LARGE");
  const wav = await send(webm(), { type: "audio/wav" });
  expect(wav.status).toBe(415);
  expect((await wav.json()).error.code).toBe("UNSUPPORTED_AUDIO");
  // Named WebM but not WebM inside.
  const disguised = await send(new Uint8Array(2048).fill(7));
  expect(disguised.status).toBe(415);
  expect((await disguised.json()).error.code).toBe("UNSUPPORTED_AUDIO");
  expect(ai.run).not.toHaveBeenCalled();
});

it("keeps neither the audio nor the transcript: no log line holds them and the one row written holds only the counts", async () => {
  const { send, fake } = setup();
  const clip = webm();
  clip.set(new TextEncoder().encode("AUDIO-MARKER"), 100);
  const response = await send(clip);
  expect((await response.json()).text).toBe(SPOKEN);
  const audio = toBase64(clip);
  for (const line of logged) {
    expect(line).not.toContain(SPOKEN);
    expect(line).not.toContain("AUDIO-MARKER");
    expect(line).not.toContain(audio.slice(0, 40));
  }
  expect(fake.writes).toHaveLength(1);
  expect(fake.writes[0].table).toBe("transcription_usage");
  expect(fake.writes[0].values).toEqual({
    userId: actor.userId,
    seconds: 10,
    engine: "workers-ai",
    ok: true,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  expect(JSON.stringify(fake.writes)).not.toContain(SPOKEN);
  // Nothing else is written: no audit row, no file.
  expect(fake.statements.filter((statement) => statement.kind !== "select")).toEqual([
    { kind: "insert", table: "transcription_usage" },
  ]);
});

it("answers empty text with success for a silent clip", async () => {
  ai.run.mockResolvedValue({ text: "", transcription_info: { duration: 4 } });
  const { send } = setup();
  const response = await send(webm(), { seconds: "4" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: "", seconds: 4 });
});

it("runs whichever engine the configuration names, through the same endpoint", async () => {
  const { send, fake } = setup({ env: { TRANSCRIBE_ENGINE: "test" } });
  const response = await send(webm());
  expect(await response.json()).toEqual({ text: TEST_TRANSCRIPT, seconds: 10 });
  expect(ai.run).not.toHaveBeenCalled();
  expect(fake.writes[0].values).toMatchObject({ engine: "test" });
});

it("answers 503 when the engine can't run here (no AI binding)", async () => {
  const { send } = setup({ env: { AI: undefined } });
  const response = await send(webm());
  expect(response.status).toBe(503);
  expect((await response.json()).error.code).toBe("TRANSCRIPTION_UNAVAILABLE");
});

it("refuses requests past the per-minute limit and the daily cap with the too-many error", async () => {
  const minute = await setup({ recent: { minute: TRANSCRIBE_PER_MINUTE, day: TRANSCRIBE_PER_MINUTE } }).send(webm());
  expect(minute.status).toBe(429);
  expect((await minute.json()).error.code).toBe("RATE_LIMITED");
  const day = await setup({ recent: { minute: 0, day: TRANSCRIBE_PER_DAY } }).send(webm());
  expect(day.status).toBe(429);
  expect((await day.json()).error.code).toBe("RATE_LIMITED");
  // Both limits are configuration values.
  const lowered = await setup({ recent: { minute: 1, day: 1 }, env: { TRANSCRIBE_PER_MINUTE: "1" } }).send(webm());
  expect(lowered.status).toBe(429);
  const raised = await setup({ recent: { minute: 0, day: TRANSCRIBE_PER_DAY }, env: { TRANSCRIBE_PER_DAY: "500" } }).send(webm());
  expect(raised.status).toBe(200);
  expect(ai.run).toHaveBeenCalledTimes(1);
});

it("answers a clear error when the engine fails, counts the failure and logs no detail", async () => {
  ai.run.mockRejectedValue(new Error(`model said: ${SPOKEN}`));
  const { send, fake } = setup();
  const response = await send(webm());
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ error: { code: "TRANSCRIPTION_FAILED", message: "Couldn't transcribe. Try again." } });
  expect(fake.writes[0].values).toMatchObject({ ok: false, engine: "workers-ai" });
  expect(logged.join("\n")).not.toContain(SPOKEN);
});

it("refuses an unsigned request", async () => {
  const response = await setup({ signedIn: false }).send(webm());
  expect(response.status).toBe(401);
  expect(ai.run).not.toHaveBeenCalled();
});
