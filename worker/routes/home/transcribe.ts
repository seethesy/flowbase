import { Hono } from "hono";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { fail, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { engineFromEnv, limitsFromEnv, recentClips, recordClip } from "../../records/home/transcription";
import {
  baseAudioType,
  CLIP_MAX_BYTES,
  CLIP_MAX_SECONDS,
  CLIP_TYPES,
  transcribeErrors,
  type Transcription,
} from "../../../shared/transcription";

// Speech to text, mounted at /api/transcribe:
//   POST /api/transcribe?seconds=<clip length>  body: the clip (audio/webm or audio/mp4)
//   → { text, seconds }
// Any signed-in person. The clip lives in memory for this request only: it
// is never written to the database, file storage, logs or Sentry, and the
// text is returned and not kept. One count row per clip sent to the engine
// (worker/records/home/transcription.ts). Changes nothing anyone else sees,
// so it sends no realtime ping (NO_PING, worker/realtime.ts).

// A recorder's own length can run a little past the browser's stop.
const LENGTH_GRACE_SECONDS = 1;
const ENGINE_TIMEOUT_MS = 30_000;

// The container's signature: WebM (EBML header) or MP4 (an "ftyp" box).
function looksLike(type: string, bytes: Uint8Array) {
  if (type === "audio/webm")
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  return String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp";
}

const withTimeout = <T>(work: Promise<T>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

export function transcribeRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));

  routes.post("/", requirePermission("auth.read"), async (c) => {
    const type = baseAudioType(c.req.header("Content-Type"));
    if (!(CLIP_TYPES as readonly string[]).includes(type))
      return fail(c, 415, transcribeErrors.badType, "Record in WebM or MP4 audio.");
    const declared = Number(c.req.header("Content-Length"));
    if (Number.isFinite(declared) && declared > CLIP_MAX_BYTES)
      return fail(c, 413, transcribeErrors.tooLarge, "The recording is too large.");
    const seconds = Number(c.req.query("seconds"));
    if (!Number.isFinite(seconds) || seconds < 0)
      return fail(c, 400, "VALIDATION_FAILED", "Send the recording's length in seconds.");
    if (seconds > CLIP_MAX_SECONDS + LENGTH_GRACE_SECONDS)
      return fail(c, 413, transcribeErrors.tooLong, `Recordings can be up to ${CLIP_MAX_SECONDS} seconds.`);
    const audio = new Uint8Array(await c.req.arrayBuffer());
    if (audio.byteLength > CLIP_MAX_BYTES)
      return fail(c, 413, transcribeErrors.tooLarge, "The recording is too large.");
    if (audio.byteLength < 8 || !looksLike(type, audio))
      return fail(c, 415, transcribeErrors.badType, "Record in WebM or MP4 audio.");

    const engine = engineFromEnv(c.env);
    if (!engine) return fail(c, 503, transcribeErrors.unavailable, "Dictation isn't set up yet.");

    const actor = c.get("actor");
    const limits = limitsFromEnv(c.env);
    const recent = await record(c, (db) => recentClips(db, actor.userId));
    if (recent.minute >= limits.perMinute)
      return fail(c, 429, transcribeErrors.tooMany, "Too many recordings. Wait a minute and try again.");
    if (recent.day >= limits.perDay)
      return fail(c, 429, transcribeErrors.tooMany, "You've reached today's dictation limit. Try again tomorrow.");

    let answer: Transcription | undefined;
    let failure: string | undefined;
    try {
      const result = await withTimeout(engine.transcribe({ audio, type, seconds }), ENGINE_TIMEOUT_MS);
      answer = { text: result.text, seconds: Math.min(result.seconds ?? seconds, CLIP_MAX_SECONDS + LENGTH_GRACE_SECONDS) };
    } catch (error) {
      // Only what kind of failure: an engine's message could quote the clip.
      failure = error instanceof Error && error.message === "timeout" ? "timeout" : "engine_error";
    }
    await record(c, (db) => recordClip(db, { userId: actor.userId, seconds: answer?.seconds ?? seconds, engine: engine.name, ok: Boolean(answer) }));
    if (!answer) {
      console.error(JSON.stringify({ event: "transcription_failed", requestId: c.get("requestId"), engine: engine.name, reason: failure }));
      return fail(c, 502, transcribeErrors.failed, "Couldn't transcribe. Try again.");
    }
    return c.json(answer);
  });
  return routes;
}
