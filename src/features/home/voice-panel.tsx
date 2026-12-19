import { useEffect, useId, useRef, type ReactNode } from "react";
import { Mic, Square } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { Button } from "../../components/ui/button";
import { ErrorText } from "../../components/shared";
import { CLIP_MAX_SECONDS } from "../../../shared/transcription";
import { keepFocus } from "./action-bar-button";
import { clock, type VoiceCapture, type VoiceError } from "./voice-capture";

// The action bar's recording strip and the transcript panel above the bar,
// shared by every voice action (Dictate, Taskify by voice). The panel's main
// button is the caller's (Insert, Copy, Make tasks).

const LEVEL_BARS = [0.55, 0.85, 1, 0.75, 0.5];

// While recording: the level, "0:07 of 1:00", Stop and Discard; while the
// clip is sent: "Transcribing…" and Discard. Drawn in the bar in place of
// its buttons.
export function RecordingStrip({ voice, focusStop }: { voice: VoiceCapture; focusStop?: boolean }) {
  const stop = useRef<HTMLButtonElement>(null);
  const recording = voice.phase === "recording" || voice.phase === "starting";
  useEscape(voice.discard);
  useEffect(() => {
    if (focusStop && voice.phase === "recording") stop.current?.focus();
  }, [focusStop, voice.phase]);
  return (
    <div className="voice-strip" data-phase={voice.phase}>
      {recording ? (
        <>
          <span className="voice-strip__level" aria-hidden="true">
            {LEVEL_BARS.map((weight, index) => (
              <span key={index} style={{ transform: `scaleY(${Math.max(0.2, Math.min(1, voice.level * weight * 1.6))})` }} />
            ))}
          </span>
          <span className="voice-strip__time">
            <T id="home.voice.elapsed" values={{ elapsed: clock(voice.elapsed), limit: clock(CLIP_MAX_SECONDS) }}>{"{elapsed} of {limit}"}</T>
          </span>
          <span className="action-bar__divider" aria-hidden="true" />
          <button ref={stop} type="button" className="voice-strip__stop" data-bar-button=""
            disabled={voice.phase !== "recording"}
            onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={voice.stop}>
            <Square size={12} aria-hidden="true" />
            <T id="home.voice.stop">Stop</T>
          </button>
        </>
      ) : (
        <span className="voice-strip__time">
          <T id="home.voice.transcribing">Transcribing…</T>
        </span>
      )}
      <button type="button" className="voice-strip__discard" data-bar-button=""
        onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={voice.discard}>
        <T id="home.voice.discard">Discard</T>
      </button>
    </div>
  );
}

// What went wrong, in words, with how to fix it.
export function VoiceErrorText({ error }: { error: VoiceError | null }) {
  if (!error) return null;
  return (
    <ErrorText message={error === "denied" ? <T id="home.voice.denied">The microphone is blocked. Allow it from the icon at the left of the address bar (site settings), then press Again.</T>
        : error === "no-mic" ? <T id="home.voice.no-mic">No microphone found. Connect one and press Again.</T>
          : error === "empty" ? <T id="home.voice.empty">Didn't catch that. Try again.</T>
            : error === "limit" ? <T id="home.voice.limit">You've used dictation a lot just now. Wait a little and try again.</T>
              : <T id="home.voice.failed">Couldn't transcribe. Try again.</T>} />
  );
}

// Esc drops the recording or the transcript first, wherever focus is, and
// before an open dialog or drawer sees it (which would close the dialog).
function useEscape(onEscape: () => void) {
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      escape.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
}

// Inside an open dialog or drawer, the panel keeps the focus it is given:
// the dialog's focus trap would otherwise pull it back.
function useKeepFocus(panel: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const inside = (node: EventTarget | null) => node instanceof Node && Boolean(panel.current?.contains(node));
    // A dialog's trap reacts to focus leaving it for the panel, and to
    // focus arriving there.
    const leaving = (event: FocusEvent) => {
      if (inside(event.relatedTarget) && (event.target as Element | null)?.closest?.("[role='dialog'], [role='alertdialog']"))
        event.stopImmediatePropagation();
    };
    const arriving = (event: FocusEvent) => {
      if (inside(event.target)) event.stopImmediatePropagation();
    };
    document.addEventListener("focusout", leaving, true);
    window.addEventListener("focusin", arriving, true);
    return () => {
      document.removeEventListener("focusout", leaving, true);
      window.removeEventListener("focusin", arriving, true);
    };
  }, [panel]);
}

// The transcript after Stop: an editable box, an optional tag (Dictate's
// "Into: <field>"), a note, and Discard, Again and the caller's main button.
// On an error it shows the message with Again and Discard.
export function TranscriptPanel({ voice, tag, note, primary, focusText }: {
  voice: VoiceCapture;
  tag?: ReactNode;
  note?: ReactNode;
  // The main button: Insert, Copy, Make tasks.
  primary: ReactNode;
  // Move focus into the transcript when it arrives (a keyboard user).
  focusText?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const label = useCopy("home.voice.transcript-label", "Transcript");
  useKeepFocus(panel);
  useEscape(voice.discard);
  const ready = voice.phase === "ready";
  useEffect(() => {
    if (ready && focusText) box.current?.focus();
  }, [ready, focusText]);
  return (
    <div ref={panel} className="voice-panel" role="region" aria-labelledby={titleId}>
      <div className="voice-panel__head">
        <p className="voice-panel__title" id={titleId}><T id="home.voice.transcript">Transcript</T></p>
        {tag && <span className="voice-panel__tag">{tag}</span>}
      </div>
      {ready ? (
        <>
          <textarea ref={box} className="voice-panel__text" rows={3} aria-label={label}
            value={voice.text} onChange={(event) => voice.setText(event.target.value)} />
          {note && <p className="voice-panel__note">{note}</p>}
        </>
      ) : (
        <VoiceErrorText error={voice.error} />
      )}
      <div className="voice-panel__actions">
        <Button type="button" variant="ghost" onClick={voice.discard}><T id="home.voice.discard">Discard</T></Button>
        <span className="voice-panel__spacer" />
        <Button type="button" variant="outline" onClick={voice.again} disabled={!voice.online}>
          <Mic size={14} aria-hidden="true" />
          <T id="home.voice.again">Again</T>
        </Button>
        {ready && primary}
      </div>
    </div>
  );
}

// Screen reader announcements: recording started, transcript arrived. The
// bar's host is a polite live region, so a line added here is read out.
export function VoiceAnnouncer({ voice }: { voice: VoiceCapture }) {
  const message = voice.phase === "recording" ? <T id="home.voice.recording">Recording. Press Stop when you're done.</T>
    : voice.phase === "transcribing" ? <T id="home.voice.transcribing">Transcribing…</T>
      : voice.phase === "ready" ? <T id="home.voice.ready">Transcript ready to check.</T>
        : null;
  return message && <span className="sr-only">{message}</span>;
}
