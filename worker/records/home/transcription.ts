import { and, eq, gte, sql } from "drizzle-orm";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { transcriptionUsage } from "../../db/schema";
import { TRANSCRIBE_PER_DAY, TRANSCRIBE_PER_MINUTE } from "../../../shared/transcription";

// Speech to text behind one engine interface, so the engine can change
// without touching any caller. Which engine runs is the TRANSCRIBE_ENGINE
// Worker var ("workers-ai" unless set). The audio is passed in memory and
// dropped with the request; nothing here stores or logs it, or the text.

export type Clip = { audio: Uint8Array; type: string; seconds: number };
export type EngineResult = { text: string; seconds?: number };
export type TranscriptionEngine = {
  name: string;
  transcribe: (clip: Clip) => Promise<EngineResult>;
};

// The words staff say that a general model gets wrong, as a hint where the
// engine takes one.
export const CATERING_HINT =
  "Catering event notes. BEO, pull list, kitchen menu, chafing dishes, canapés, hors d'oeuvres, crudités, charcuterie, " +
  "bartender, linens, load-in, walkthrough, tasting, proposal, deposit, headcount, venue, tent, rentals.";

export const WORKERS_AI_WHISPER = "@cf/openai/whisper-large-v3-turbo";

// Base64 without Node's Buffer, in chunks so a large clip doesn't overflow
// the argument list.
export function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Cloudflare Workers AI Whisper through the Worker's AI binding. English,
// the catering hint and voice-activity filtering, so silence answers empty
// text rather than an invented sentence.
export function workersAiEngine(ai: NonNullable<Bindings["AI"]>): TranscriptionEngine {
  return {
    name: "workers-ai",
    async transcribe(clip) {
      const answer = (await ai.run(WORKERS_AI_WHISPER, {
        audio: toBase64(clip.audio),
        task: "transcribe",
        language: "en",
        vad_filter: true,
        initial_prompt: CATERING_HINT,
      })) as { text?: unknown; transcription_info?: { duration?: unknown } } | null;
      const duration = answer?.transcription_info?.duration;
      return {
        text: typeof answer?.text === "string" ? answer.text.trim() : "",
        seconds: typeof duration === "number" && Number.isFinite(duration) ? duration : undefined,
      };
    },
  };
}

// A stand-in that answers a fixed sentence without calling anything: for the
// browser tests and local runs with no AI binding.
export const TEST_TRANSCRIPT = "Check the west entrance before the truck arrives on Friday.";
export const testEngine: TranscriptionEngine = {
  name: "test",
  transcribe: async () => ({ text: TEST_TRANSCRIPT }),
};

// The configured engine, or undefined when it can't run here (no AI binding).
export function engineFromEnv(env: Partial<Bindings> | undefined): TranscriptionEngine | undefined {
  const name = env?.TRANSCRIBE_ENGINE?.trim() || "workers-ai";
  if (name === "test") return testEngine;
  if (name === "workers-ai") return env?.AI ? workersAiEngine(env.AI) : undefined;
  return undefined;
}

const positive = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return value && Number.isInteger(number) && number > 0 ? number : fallback;
};
// Per-person limits: clips a minute and clips in 24 hours.
export const limitsFromEnv = (env: Partial<Bindings> | undefined) => ({
  perMinute: positive(env?.TRANSCRIBE_PER_MINUTE, TRANSCRIBE_PER_MINUTE),
  perDay: positive(env?.TRANSCRIBE_PER_DAY, TRANSCRIBE_PER_DAY),
});

// The person's clips in the last minute and the last 24 hours.
export async function recentClips(db: Db, userId: string) {
  const [row] = await db
    .select({
      minute: sql<number>`count(*) filter (where ${transcriptionUsage.createdAt} >= now() - interval '1 minute')::int`,
      day: sql<number>`count(*)::int`,
    })
    .from(transcriptionUsage)
    .where(and(eq(transcriptionUsage.userId, userId), gte(transcriptionUsage.createdAt, sql`now() - interval '1 day'`)));
  return { minute: row?.minute ?? 0, day: row?.day ?? 0 };
}

// The count row: who, when, clip seconds, the engine and whether it worked.
export async function recordClip(db: Db, row: { userId: string; seconds: number; engine: string; ok: boolean }) {
  await db.insert(transcriptionUsage).values({
    userId: row.userId,
    seconds: Math.max(0, Math.ceil(row.seconds)),
    engine: row.engine,
    ok: row.ok,
    createdBy: row.userId,
    updatedBy: row.userId,
  });
}
