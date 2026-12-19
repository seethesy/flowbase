import { authFetch } from "./auth";
import { ApiRequestError } from "./core";
import { apiErrorSchema } from "../../shared/api";
import { TRANSCRIBE_PATH, transcriptionSchema, type Transcription } from "../../shared/transcription";

// Speech to text: sends one recorded clip and answers with its text. The
// clip goes in the request body only; nothing is kept in the browser.
export async function transcribe(clip: Blob, seconds: number, signal?: AbortSignal): Promise<Transcription> {
  const response = await authFetch(`${TRANSCRIBE_PATH}?seconds=${Math.round(seconds * 10) / 10}`, {
    method: "POST",
    headers: { "Content-Type": clip.type || "audio/webm" },
    body: clip,
    signal,
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = apiErrorSchema.safeParse(json);
    throw new ApiRequestError(
      response.status,
      error.success ? error.data.error.code : "UNKNOWN",
      error.success ? error.data.error.message : `The request failed (${response.status}).`,
      [],
      error.success ? error.data.error.requestId : null,
    );
  }
  return transcriptionSchema.parse(json);
}
