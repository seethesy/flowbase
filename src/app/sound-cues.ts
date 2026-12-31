import type { QueryClient } from "@tanstack/react-query";
import { plainPath } from "./entrance";
import { startFirstLoadSound } from "./first-load-sound";
import { onPageCrossfade, onPlainPageChange } from "./page-transition";
import { keyPressTarget, playSound, pressed, setQuietWhen, unlockAudio } from "./sounds";

// Where the app's moments meet the sounds (sounds.ts), started once at start-up
// (main.tsx), before the first-load entrance can fade:
//   - the dark screen starting to fade plays Whoosh and note, or the first
//     press after it where the browser blocks sound (first-load-sound.ts);
//   - a page change plays Low whisper, as its crossfade starts or, with no
//     crossfade, as the page changes;
//   - any press of a button, a link drawn as one or a toggle plays Pop unless
//     it has a sound of its own;
//   - more unread messages or notifications than before plays Bubble, however
//     they arrived (a live ping or a poll);
//   - saves, creations, deletes and errors play theirs where they happen
//     (created.ts, toast.tsx, the table Delete, dialogs, ErrorText).
// Nothing plays while the live editor is open or on print and offline pages.

// The unread counts that mean something new arrived: the conversation list
// (features/home/messages-badge.ts) and the notification bell
// (features/home/notifications.tsx).
const arrivals: { key: string; count: (data: unknown) => number | undefined }[] = [
  { key: JSON.stringify(["messages", "list"]), count: (data) => (data as { unreadTotal?: number } | undefined)?.unreadTotal },
  { key: JSON.stringify(["notifications", "inbox"]), count: (data) => (data as { unreadCount?: number } | undefined)?.unreadCount },
];

// Plays Bubble when an unread count goes up. The first count read is the
// starting point, never an arrival.
export function watchArrivals(client: QueryClient): () => void {
  const seen = new Map<string, number>();
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    const watched = arrivals.find((each) => each.key === event.query.queryHash);
    if (!watched) return;
    const count = watched.count(event.query.state.data);
    if (typeof count !== "number") return;
    const before = seen.get(watched.key);
    seen.set(watched.key, count);
    if (before !== undefined && count > before) playSound("message");
  });
}

const editorOpen = () =>
  typeof document !== "undefined" && (document.body.classList.contains("workspace-editing") || document.body.classList.contains("live-editing"));
const onPlainPage = () =>
  typeof window !== "undefined" && plainPath(window.location.hash.replace(/^#/, "").split("?")[0] || "/");

export function startSoundCues(client: QueryClient): () => void {
  setQuietWhen(() => editorOpen() || onPlainPage());
  const firstLoad = startFirstLoadSound();
  const unlock = () => unlockAudio(firstLoad.takesPress());
  // A finger's press lets audio start only as it ends, with its click.
  const press = (event: MouseEvent) => {
    if (firstLoad.takesPress()) unlockAudio(true);
    pressed(event.target);
  };
  // Enter and Space on a button click it, so `press` hears them. A control
  // that handles the key itself (a dropdown) cancels that click: its press is
  // read before its handlers run and counted once they have taken the key.
  let keyed: Element | null = null;
  const keyDown = (event: KeyboardEvent) => {
    keyed = keyPressTarget(event);
  };
  const keyTaken = (event: KeyboardEvent) => {
    if (keyed && event.defaultPrevented) pressed(keyed);
    keyed = null;
  };
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
  document.addEventListener("keydown", keyDown, true);
  document.addEventListener("keydown", keyTaken);
  document.addEventListener("click", press, true);
  const stops = [
    firstLoad.stop,
    onPageCrossfade(() => playSound("page")),
    onPlainPageChange(() => playSound("page")),
    watchArrivals(client),
  ];
  return () => {
    document.removeEventListener("pointerdown", unlock, true);
    document.removeEventListener("keydown", unlock, true);
    document.removeEventListener("keydown", keyDown, true);
    document.removeEventListener("keydown", keyTaken);
    document.removeEventListener("click", press, true);
    stops.forEach((stop) => stop());
  };
}
