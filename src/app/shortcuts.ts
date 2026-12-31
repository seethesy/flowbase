import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  keysText, shortcutIds, shortcutKeys, shortcuts,
  type ShortcutChanges, type ShortcutDevice, type ShortcutId, type ShortcutKeys,
} from "../../shared/shortcuts";

// The signed-in person's keyboard shortcuts: their keys, the tooltips that show
// them, and the one key handler (useShortcutHandler, mounted by the app shell).
// What each shortcut does is in src/components/layout/shortcut-actions.tsx;
// loading and saving a person's own keys is in ./shortcut-setting.ts.

// ---- The person's keys ----------------------------------------------------

type Current = { changes: ShortcutChanges; keys: ShortcutKeys };
const currentOf = (changes: ShortcutChanges): Current => ({ changes, keys: shortcutKeys(changes) });
let current = currentOf({});
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function applyShortcuts(changes: ShortcutChanges) {
  current = currentOf(changes);
  for (const listener of listeners) listener();
}
export const currentShortcuts = () => current;
export const useShortcuts = (): Current => useSyncExternalStore(subscribe, () => current);

// ---- Showing them ---------------------------------------------------------

// The device in use. An iPad with a keyboard has a Mac's keys.
export const shortcutDevice = (): ShortcutDevice =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "mac" : "windows";

// A tooltip with the shortcut's keys after it: "New task (N)". Without a
// shortcut, or once the person took its keys away, the tooltip as it was.
export function useShortcutTitle(id: ShortcutId | undefined, title?: string): string | undefined {
  const keys = useShortcutKeys(id);
  return id && keys ? `${title ?? shortcuts[id].name} (${keys})` : title;
}
// A shortcut's keys as this device names them: "Ctrl+K".
export function useShortcutKeys(id: ShortcutId | undefined): string | null {
  const keys = useSyncExternalStore(subscribe, () => (id ? current.keys[id] : null));
  return keys && keysText(keys, shortcutDevice());
}
// The Go to shortcut that opens a page.
export const shortcutTo = (path: string): ShortcutId | undefined => shortcutIds.find((id) => shortcuts[id].to === path);

// ---- Reading keys ---------------------------------------------------------

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

// A press as shortcuts are written ("mod+k", "shift+n", "?"), or null for one
// that can't be part of a shortcut. On a Mac, Ctrl isn't ⌘'s twin.
export function pressOf(event: KeyPress, device = shortcutDevice()): string | null {
  const [mod, other] = device === "mac" ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (other || event.altKey || [...event.key].length !== 1 || event.key === " ") return null;
  const key = event.key.toLowerCase();
  // Shift is already in a character such as "?".
  const letter = key !== event.key.toUpperCase();
  return `${mod ? "mod+" : ""}${event.shiftKey && letter ? "shift+" : ""}${key}`;
}

// Where a plain key is typed, or picks an option.
const TYPED_IN = "textarea, select, [role='textbox'], [role='combobox'], [role='listbox'], [role='searchbox']";
const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);
const editorOf = (target: Element) => target.closest("[contenteditable]:not([contenteditable='false'])");
export function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) return !NOT_TYPED.has(target.type);
  return Boolean(target.closest(TYPED_IN) ?? editorOf(target));
}
// A text editor's own keys, whether or not it has taken them itself.
const EDITOR_KEYS = new Set(["mod+b", "mod+i", "mod+u"]);

// How long the second key of a sequence is waited for.
export const SEQUENCE_MS = 1500;

// Reads presses and answers with the action whose keys were pressed.
export function shortcutReader(keysNow: () => ShortcutKeys, now: () => number = Date.now) {
  let first: { press: string; at: number } | null = null;
  return (event: KeyPress & Pick<KeyboardEvent, "target" | "defaultPrevented" | "repeat" | "isComposing">): ShortcutId | null => {
    // Shift on its way to the second key.
    if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return null;
    const before = first && now() - first.at <= SEQUENCE_MS ? first.press : null;
    first = null;
    if (event.defaultPrevented || event.repeat || event.isComposing) return null;
    const press = pressOf(event);
    if (!press) return null;
    const plain = !press.startsWith("mod+");
    if (plain && typingIn(event.target)) return null;
    if (EDITOR_KEYS.has(press) && event.target instanceof Element && editorOf(event.target)) return null;
    const keys = keysNow();
    const having = (wanted: string) => shortcutIds.find((id) => keys[id] === wanted) ?? null;
    const second = before && plain ? having(`${before} ${press}`) : null;
    if (second) return second;
    const alone = having(press);
    if (!alone && plain && shortcutIds.some((id) => keys[id]?.startsWith(`${press} `))) first = { press, at: now() };
    return alone;
  };
}

// The app's one key handler. It listens on the window, after everything on the
// page, so a key that a control, an editor or the page editor took is theirs.
// The browser never acts on a shortcut's keys, even where they do nothing or
// are held down: held, they act once.
export function useShortcutHandler(run: (id: ShortcutId) => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const read = shortcutReader(() => current.keys);
    let taken = false;
    const onKey = (event: KeyboardEvent) => {
      const id = read(event);
      if (!event.repeat) taken = Boolean(id);
      else if (taken) event.preventDefault();
      if (!id) return;
      event.preventDefault();
      latest.current(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
