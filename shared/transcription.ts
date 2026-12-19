import { z } from "zod";

// Speech to text for Dictate and Taskify by voice: the browser records a
// short clip and POSTs it to /api/transcribe, which answers with its text.
// The audio and the text are never stored or logged.

export const TRANSCRIBE_PATH = "/api/transcribe";
// The longest clip, in seconds. The browser stops recording here by itself.
export const CLIP_MAX_SECONDS = 60;
// The largest clip, in bytes. A minute of browser-recorded speech is well
// under 1 MB (Opus or AAC); the cap leaves room for a high bit rate.
export const CLIP_MAX_BYTES = 4 * 1024 * 1024;
// The formats browsers record: WebM with Opus (Chrome, Edge, Firefox) and MP4
// with AAC (Safari). The recorder asks for these, in this order.
export const CLIP_TYPES = ["audio/webm", "audio/mp4"] as const;
export const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4"] as const;

// Default limits per person; the Worker vars TRANSCRIBE_PER_MINUTE and
// TRANSCRIBE_PER_DAY override them.
export const TRANSCRIBE_PER_MINUTE = 6;
export const TRANSCRIBE_PER_DAY = 150;

// The error codes the endpoint answers with (besides the usual 401).
export const transcribeErrors = {
  tooLong: "CLIP_TOO_LONG",
  tooLarge: "CLIP_TOO_LARGE",
  badType: "UNSUPPORTED_AUDIO",
  tooMany: "RATE_LIMITED",
  failed: "TRANSCRIPTION_FAILED",
  unavailable: "TRANSCRIPTION_UNAVAILABLE",
} as const;

export const transcriptionSchema = z.object({
  // Empty when nothing was said (silence is not an error).
  text: z.string(),
  // The clip's length in seconds.
  seconds: z.number().nonnegative(),
});
export type Transcription = z.infer<typeof transcriptionSchema>;

// The bare type of a Content-Type header ("audio/webm;codecs=opus" → "audio/webm").
export const baseAudioType = (contentType: string | null | undefined) =>
  (contentType ?? "").split(";")[0].trim().toLowerCase();
