import { shortcutIds, shortcutKeys, shortcuts, type ShortcutChanges, type ShortcutId } from "./shortcuts";

// Which keys a person may give an action (Settings › Keyboard shortcuts),
// checked by the card and again by the API.

// One press: a character, with Ctrl (⌘) or Shift or both.
const PRESS = /^(mod\+)?(shift\+)?[^\sA-Z]$/u;

// Keys with Ctrl (⌘) that the browser, the device or a text box keeps for
// itself: tabs and windows, reload, find, print, zoom, copy, paste and undo.
const KEPT = new Set([..."acdfghlmnopqrtuvwxyz0123456789+-=_,`"]);
const KEPT_WITH_SHIFT = new Set([..."abcdghijmnopqrtvwyz"]);

export type KeyProblem = "browser" | "unusable";

// Why these keys can't be a shortcut, or null when they can.
export function keyProblem(keys: string): KeyProblem | null {
  const presses = keys.split(" ");
  if (presses.length > 2 || !presses.every((press) => PRESS.test(press))) return "unusable";
  // A sequence is two plain keys.
  if (presses.length === 2) return presses.some((press) => press.startsWith("mod+")) ? "unusable" : null;
  if (!keys.startsWith("mod+")) return null;
  const rest = keys.slice(4);
  return (rest.startsWith("shift+") ? KEPT_WITH_SHIFT.has(rest.slice(6)) : KEPT.has(rest)) ? "browser" : null;
}

// Two shortcuts can't both work when they are the same, or when one is the
// first key of the other ("g" and "g d").
const clash = (a: string, b: string) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);

// The other actions these keys already belong to.
export function shortcutsUsing(keys: string, except: ShortcutId, changes: ShortcutChanges): ShortcutId[] {
  const current = shortcutKeys(changes);
  return shortcutIds.filter((id) => id !== except && current[id] !== null && clash(current[id]!, keys));
}

// The changes after giving `id` these keys (null: no shortcut), taken from
// whichever actions had them. An action back on its default isn't a change.
export function withShortcut(changes: ShortcutChanges, id: ShortcutId, keys: string | null): ShortcutChanges {
  const next = { ...changes };
  if (keys !== null) for (const other of shortcutsUsing(keys, id, changes)) next[other] = null;
  if (keys === shortcuts[id].keys) delete next[id];
  else next[id] = keys;
  return next;
}

const allowed = (id: ShortcutId, keys: string | null) => !shortcuts[id].fixed && (keys === null || keyProblem(keys) === null);

// The first action whose new keys aren't allowed, or null.
export const badShortcut = (changes: ShortcutChanges): ShortcutId | null =>
  shortcutIds.find((id) => changes[id] !== undefined && !allowed(id, changes[id]!)) ?? null;

// Saved changes without what isn't allowed any more, or whose action is gone.
export const allowedShortcuts = (saved: ShortcutChanges): ShortcutChanges =>
  Object.fromEntries(shortcutIds.filter((id) => saved[id] !== undefined && allowed(id, saved[id]!)).map((id) => [id, saved[id]]));
