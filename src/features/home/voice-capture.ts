import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CLIP_MAX_SECONDS, RECORDER_TYPES } from "../../../shared/transcription";
import { transcribe } from "../../services/transcription";
import { ApiRequestError } from "../../services/core";

// Voice capture for the action bar (Dictate, Taskify by voice): record one
// clip of up to a minute, send it to speech to text, and hold the editable
// transcript. The clip is held in memory only until it is sent, then
// dropped: never saved on the device, never kept for a later upload.

// The format to ask the browser for, or undefined when it can't record.
export function recorderType(): string | undefined {
  if (typeof window === "undefined" || typeof window.MediaRecorder === "undefined") return undefined;
  if (!navigator.mediaDevices?.getUserMedia) return undefined;
  const supported = (type: string) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  };
  return RECORDER_TYPES.find(supported);
}

// Online or not, following the browser's online and offline events.
const subscribeOnline = (listener: () => void) => {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
};
export const useOnline = () =>
  useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

export type RecordedClip = { blob: Blob; seconds: number };

// One recording from the microphone. Chunks are held only until stop()
// hands them over as one clip; cancel() drops them. The microphone is
// released either way.
export type Recorder = {
  stop: () => Promise<RecordedClip>;
  cancel: () => void;
  // Chunks still held (0 once the clip is handed over or dropped).
  held: () => number;
};

export async function startRecorder(type: string, onLevel?: (level: number) => void): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, { mimeType: type });
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };
  const started = performance.now();
  // The level meter: loudness of the last few milliseconds, about 12 times a
  // second. Skipped where the browser has no Web Audio.
  let audio: AudioContext | undefined;
  let frame = 0;
  if (onLevel && typeof AudioContext !== "undefined") {
    try {
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      audio.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let last = 0;
      const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        if (now - last < 80) return;
        last = now;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 4));
      };
      frame = requestAnimationFrame(tick);
    } catch {
      audio = undefined;
    }
  }
  const release = () => {
    if (frame) cancelAnimationFrame(frame);
    void audio?.close().catch(() => {});
    for (const track of stream.getTracks()) track.stop();
  };
  recorder.start(250);
  return {
    held: () => chunks.length,
    cancel: () => {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
      chunks = [];
      release();
    },
    stop: () =>
      new Promise<RecordedClip>((resolve) => {
        const seconds = (performance.now() - started) / 1000;
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: recorder.mimeType || type });
          chunks = [];
          release();
          resolve({ blob, seconds });
        };
        if (recorder.state === "inactive") recorder.onstop(new Event("stop"));
        else recorder.stop();
      }),
  };
}

export type VoicePhase = "idle" | "starting" | "recording" | "transcribing" | "ready" | "error";
// denied: the microphone was refused; no-mic: none found; empty: nothing
// was heard; limit: over the person's limit; failed: anything else.
export type VoiceError = "denied" | "no-mic" | "empty" | "limit" | "failed";

export type VoiceCapture = {
  // The browser can record (else the button isn't drawn).
  supported: boolean;
  online: boolean;
  phase: VoicePhase;
  // Who started the recording ("dictate", "taskify"): the one that shows the transcript.
  purpose: string | null;
  // Seconds recorded so far, and the microphone level (0 to 1).
  elapsed: number;
  level: number;
  // The transcript, editable until the person uses or drops it.
  text: string;
  setText: (text: string) => void;
  error: VoiceError | null;
  // Asks for the microphone (the browser's own prompt the first time) and records.
  start: (purpose: string) => Promise<void>;
  // Ends the recording and sends it; the transcript arrives as phase "ready".
  stop: () => void;
  // Drops the recording, the request in flight and the transcript.
  discard: () => void;
  // Records a new clip for the same purpose; its transcript replaces the old one.
  again: () => void;
};

const errorOf = (error: unknown): VoiceError => {
  if (error instanceof ApiRequestError && (error.code === "RATE_LIMITED" || error.status === 429)) return "limit";
  return "failed";
};

export function useVoiceCapture(): VoiceCapture {
  const type = useRef(recorderType()).current;
  const online = useOnline();
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [purpose, setPurpose] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [text, setText] = useState("");
  const [error, setError] = useState<VoiceError | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const request = useRef<AbortController | null>(null);
  // Bumped by every start and discard, so a late answer from an earlier
  // recording is ignored.
  const run = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    window.clearInterval(timer.current);
    timer.current = undefined;
    recorder.current?.cancel();
    recorder.current = null;
    request.current?.abort();
    request.current = null;
  }, []);
  useEffect(() => clear, [clear]);

  const send = useCallback(async (current: number) => {
    const active = recorder.current;
    if (!active) return;
    window.clearInterval(timer.current);
    timer.current = undefined;
    recorder.current = null;
    setPhase("transcribing");
    setLevel(0);
    const clip = await active.stop();
    if (run.current !== current) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      const answer = await transcribe(clip.blob, Math.min(clip.seconds, CLIP_MAX_SECONDS), controller.signal);
      if (run.current !== current) return;
      if (!answer.text.trim()) {
        setError("empty");
        setPhase("error");
        return;
      }
      setText(answer.text.trim());
      setError(null);
      setPhase("ready");
    } catch (failure) {
      if (run.current !== current) return;
      setError(errorOf(failure));
      setPhase("error");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, []);

  const start = useCallback(async (next: string) => {
    if (!type) return;
    clear();
    const current = ++run.current;
    setPurpose(next);
    setError(null);
    setElapsed(0);
    setLevel(0);
    setPhase("starting");
    let started: Recorder;
    try {
      started = await startRecorder(type, (value) => {
        if (run.current === current) setLevel(value);
      });
    } catch (failure) {
      if (run.current !== current) return;
      const name = failure instanceof DOMException ? failure.name : "";
      setError(name === "NotAllowedError" || name === "SecurityError" ? "denied"
        : name === "NotFoundError" || name === "OverconstrainedError" ? "no-mic" : "failed");
      setPhase("error");
      return;
    }
    if (run.current !== current) {
      started.cancel();
      return;
    }
    recorder.current = started;
    setPhase("recording");
    const began = performance.now();
    timer.current = window.setInterval(() => {
      const seconds = (performance.now() - began) / 1000;
      setElapsed(Math.min(seconds, CLIP_MAX_SECONDS));
      // Recording stops by itself at the limit.
      if (seconds >= CLIP_MAX_SECONDS) void send(current);
    }, 200);
  }, [type, clear, send]);

  const stop = useCallback(() => void send(run.current), [send]);
  const discard = useCallback(() => {
    run.current++;
    clear();
    setPhase("idle");
    setPurpose(null);
    setText("");
    setError(null);
    setElapsed(0);
    setLevel(0);
  }, [clear]);
  const again = useCallback(() => {
    if (purpose) void start(purpose);
  }, [purpose, start]);

  return { supported: Boolean(type), online, phase, purpose, elapsed, level, text, setText, error, start, stop, discard, again };
}

// "0:07" for 7 seconds.
export const clock = (seconds: number) => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
