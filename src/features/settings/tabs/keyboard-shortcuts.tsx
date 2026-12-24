import { useEffect, useRef, useState } from "react";
import { Button, ErrorText, Section } from "../../../components/shared";
import { Keys, ShortcutName, ShortcutTable } from "../../../components/shortcut-table";
import { joined, T } from "../../../app/copy";
import { saveShortcuts } from "../../../app/shortcut-setting";
import { pressOf, shortcutDevice, useShortcuts } from "../../../app/shortcuts";
import { keyProblem, shortcutsUsing, withShortcut, type KeyProblem } from "../../../../shared/shortcut-rules";
import { keysText, shortcuts, type ShortcutChanges, type ShortcutDevice, type ShortcutId } from "../../../../shared/shortcuts";
import "./keyboard-shortcuts.css";

// Settings › Keyboard shortcuts: a person's own keys for every action, used at
// once and on every device they sign in on. Pressing an action's keys, in
// either column, waits for new ones, which count for Windows and Mac alike.

// How long a key waits for a second one before it is the shortcut by itself.
export const SECOND_KEY_MS = 1000;

type Recording = { id: ShortcutId; device: ShortcutDevice; first: string | null; problem: { keys: string | null; kind: KeyProblem } | null };

export function KeyboardShortcutsCard() {
  const { changes, keys } = useShortcuts();
  const [recording, setRecording] = useState<Recording | null>(null);
  // Keys another action has, waiting for Replace or Cancel.
  const [conflict, setConflict] = useState<{ id: ShortcutId; keys: string } | null>(null);
  const [error, setError] = useState("");

  const save = async (next: ShortcutChanges) => {
    setConflict(null);
    setError("");
    try {
      await saveShortcuts(next);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const give = (id: ShortcutId, wanted: string) => {
    if (wanted === keys[id]) return;
    if (shortcutsUsing(wanted, id, changes).length) setConflict({ id, keys: wanted });
    else void save(withShortcut(changes, id, wanted));
  };
  const finish = (id: ShortcutId, wanted: string) => {
    const kind = keyProblem(wanted);
    if (kind) return setRecording((now) => now && { ...now, first: null, problem: { keys: wanted, kind } });
    setRecording(null);
    give(id, wanted);
  };

  // While it waits, every key is the new shortcut's: nothing else on the page
  // or in the app hears it.
  const onKey = (event: KeyboardEvent) => {
    if (!recording) return;
    if (event.key === "Tab") return setRecording(null);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || ["Shift", "Control", "Meta", "Alt"].includes(event.key)) return;
    const { id, first } = recording;
    if (event.key === "Escape") return setRecording(null);
    if (event.key === "Backspace") {
      setRecording(null);
      if (keys[id] !== null) void save(withShortcut(changes, id, null));
      return;
    }
    const press = pressOf(event);
    if (!press) return setRecording({ ...recording, first: null, problem: { keys: null, kind: "unusable" } });
    if (press.startsWith("mod+")) finish(id, press);
    else if (first) finish(id, `${first} ${press}`);
    else setRecording({ ...recording, first: press, problem: null });
  };
  const latest = useRef({ onKey, finish });
  latest.current = { onKey, finish };
  const waiting = recording !== null;
  useEffect(() => {
    if (!waiting) return;
    const listen = (event: KeyboardEvent) => latest.current.onKey(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, [waiting]);
  const first = recording?.first;
  const id = recording?.id;
  useEffect(() => {
    if (!first || !id) return;
    const timer = window.setTimeout(() => latest.current.finish(id, first), SECOND_KEY_MS);
    return () => window.clearTimeout(timer);
  }, [first, id]);

  const cell = (id: ShortcutId, device: ShortcutDevice) => {
    if (shortcuts[id].fixed) return <Keys keys={keys[id]} device={device} />;
    const active = recording?.id === id && recording.device === device;
    return (
      <button type="button" className={`shortcut-change${active ? " is-waiting" : ""}`}
        aria-label={active ? `Press the New Keys for ${shortcuts[id].name}`
          : `Change ${shortcuts[id].name} (${device === "mac" ? "Mac" : "Windows"}), Now ${keys[id] ? keysText(keys[id], device) : "None"}`}
        onClick={(event) => {
          // Safari doesn't focus a pressed button, and leaving it is what ends the wait.
          event.currentTarget.focus();
          setConflict(null);
          setError("");
          setRecording({ id, device, first: null, problem: null });
        }}
        onBlur={() => active && setRecording(null)}>
        {!active ? <Keys keys={keys[id]} device={device} />
          : recording.first ? <><Keys keys={recording.first} device={device} /> …</>
            : <T id="settings.shortcuts.press">Press keys…</T>}
      </button>
    );
  };
  const last = (id: ShortcutId) => !shortcuts[id].fixed && (
    <Button variant="ghost" aria-label={`Reset ${shortcuts[id].name}`} disabled={changes[id] === undefined}
      onClick={() => give(id, shortcuts[id].keys)}>
      <T id="settings.shortcuts.reset">Reset</T>
    </Button>
  );
  const below = (id: ShortcutId) => {
    if (conflict?.id === id) {
      const others = shortcutsUsing(conflict.keys, id, changes);
      return (
        <div className="shortcut-conflict" role="alert">
          <span>
            <T id="settings.shortcuts.used" values={{ keys: keysText(conflict.keys, shortcutDevice()), names: joined(others.map((other) => <ShortcutName key={other} id={other} />), ", ") }}>
              {"{keys} is already used by {names}."}
            </T>
          </span>
          <Button onClick={() => void save(withShortcut(changes, id, conflict.keys))}><T id="settings.shortcuts.replace">Replace</T></Button>
          <Button variant="outline" onClick={() => setConflict(null)}><T id="settings.shortcuts.cancel">Cancel</T></Button>
        </div>
      );
    }
    const problem = recording?.id === id ? recording.problem : null;
    return problem && (
      <span role="alert" className="error-message">
        {problem.kind === "browser" && problem.keys
          ? <T id="settings.shortcuts.browser" values={{ keys: keysText(problem.keys, shortcutDevice()) }}>{"{keys} is used by the browser. Choose other keys."}</T>
          : <T id="settings.shortcuts.unusable">Those keys can't be a shortcut. Use a letter, number or symbol, alone or with Ctrl (⌘ on a Mac).</T>}
      </span>
    );
  };

  return (
    <Section title={<T id="settings.shortcuts.title">Keyboard Shortcuts</T>} collapsible>
      <p className="settings-hint"><T id="settings.shortcuts.hint">Click an action's keys, then press one key, two in a row, or Ctrl (⌘ on a Mac) with a key. Esc cancels and Backspace leaves no shortcut. Your keys work on every device you sign in on.</T></p>
      <ErrorText message={error} />
      <ShortcutTable cell={cell} last={last} below={below} />
      <div className="form-actions">
        <Button variant="outline" disabled={!Object.keys(changes).length} onClick={() => void save({})}>
          <T id="settings.shortcuts.reset-all">Reset All</T>
        </Button>
      </div>
    </Section>
  );
}
