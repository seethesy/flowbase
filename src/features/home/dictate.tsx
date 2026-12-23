import { useRef, useState } from "react";
import { Mic } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { Button } from "../../components/ui/button";
import { showToast } from "../../components/shared/toast";
import { BarButton } from "./action-bar-button";
import { DICTATE_ON } from "./dictate-switch";
import { currentTarget, insertText, type TextTarget } from "./insert-text";
import type { VoiceCapture } from "./voice-capture";
import { TranscriptPanel } from "./voice-panel";

// Dictate: speak a short note or a field's text. Records up to a minute,
// shows the transcript to edit, and puts it into the field that had focus
// when Dictate was pressed only on Insert (or Copy with no field). Nothing
// is inserted, saved or sent anywhere else before that. The button is the
// only way in, and shows only while DICTATE_ON is true.

export const DICTATE = "dictate";

export function useDictate(voice: VoiceCapture) {
  const target = useRef<TextTarget | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const label = useCopy("home.action-bar.dictate", "Dictate");
  const offlineLabel = useCopy("home.action-bar.dictate-offline", "Needs a connection");
  const copied = useCopy("home.voice.copied", "Copied");
  const copyFailed = useCopy("home.voice.copy-failed", "Couldn't copy. Select the text and copy it.");

  const begin = (keyboard: boolean) => {
    if (!voice.online) return;
    target.current = currentTarget();
    setByKeyboard(keyboard);
    void voice.start(DICTATE);
  };
  const close = () => {
    target.current = null;
    voice.discard();
  };
  const insert = () => {
    const into = target.current;
    if (into && insertText(into, voice.text)) close();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(voice.text);
      showToast({ lead: copied, check: true });
      close();
    } catch {
      showToast({ lead: copyFailed });
    }
  };

  // Switched off, or in a browser that can't record, there is no button.
  const button = DICTATE_ON && voice.supported ? (
    <BarButton label={voice.online ? label : offlineLabel} onPress={begin} data-bar-slot="dictate"
      disabled={!voice.online}>
      <Mic size={18} aria-hidden="true" />
    </BarButton>
  ) : null;

  const into = target.current?.element.isConnected ? target.current : null;
  const showPanel = voice.purpose === DICTATE && (voice.phase === "ready" || voice.phase === "error");
  const panel = showPanel ? (
    <TranscriptPanel
      voice={voice}
      focusText={byKeyboard}
      tag={into ? (into.name
        ? <T id="home.voice.into" values={{ field: into.name }}>{"Into: {field}"}</T>
        : <T id="home.voice.into-field">Into: this field</T>) : undefined}
      note={into ? <T id="home.voice.note">The recording is deleted. Nothing is saved until you insert.</T>
        : <T id="home.voice.note-copy">The recording is deleted. Nothing is saved or sent anywhere.</T>}
      primary={into ? (
        <Button type="button" onClick={insert} disabled={!voice.text.trim()}><T id="home.voice.insert">Insert</T></Button>
      ) : (
        <Button type="button" onClick={() => void copy()} disabled={!voice.text.trim()}><T id="home.voice.copy">Copy</T></Button>
      )}
    />
  ) : null;

  return { button, panel, byKeyboard: byKeyboard && voice.purpose === DICTATE };
}
