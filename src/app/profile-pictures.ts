import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_SHOW_PICTURES, type ProfilePictures } from "../../shared/profile-pictures";
import { profilePicturesApi } from "../services/profile-pictures";
import { optimisticSetting } from "./optimistic";
import { alsoClear, queryClient } from "./queryClient";
import { showSaved } from "./saved-value";

// People's profile pictures, for every circle that shows a person
// (src/components/shared/person-avatar.tsx). Who has a picture is one list the
// app shell loads and keeps fresh; a picture's file is fetched once with the
// session, for however many circles show it, and kept as an object URL while
// any does. Outside the shell (print views, sign-in) nobody has a picture, so
// those show initials.

const KEY = ["profile-pictures"];
const none: ProfilePictures = { show: DEFAULT_SHOW_PICTURES, pictures: {} };
let current = none;

const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
function put(next: ProfilePictures) {
  current = next;
  emit();
}

// ---- The files ----------------------------------------------------------------

// A picture nobody shows any more is let go after this, so moving between pages
// doesn't fetch it again.
export const KEEP_MS = 60_000;
type File = { url: string | null; holders: number; timer?: ReturnType<typeof setTimeout> };
const files = new Map<string, File>();

function drop(pictureId: string, file: File) {
  clearTimeout(file.timer);
  if (files.get(pictureId) === file) files.delete(pictureId);
  if (file.url) URL.revokeObjectURL(file.url);
  file.url = null;
}
function letGoLater(pictureId: string, file: File) {
  file.timer = setTimeout(() => drop(pictureId, file), KEEP_MS);
}
// Keeps a picture's file while a circle shows it; the first one fetches it. One
// that can't be read is asked for again by the next circle to open.
function hold(pictureId: string) {
  let file = files.get(pictureId);
  if (!file) {
    file = { url: null, holders: 0 };
    files.set(pictureId, file);
    void read(pictureId, file);
  }
  const held = file;
  clearTimeout(held.timer);
  held.holders += 1;
  return () => {
    held.holders -= 1;
    if (held.holders > 0) return;
    if (held.url) letGoLater(pictureId, held);
    else drop(pictureId, held);
  };
}
async function read(pictureId: string, file: File) {
  try {
    const picture = await profilePicturesApi.file(pictureId);
    if (files.get(pictureId) !== file) return;
    file.url = URL.createObjectURL(picture);
    emit();
  } catch {
    // The circle stays on initials.
  }
}

// Signed out, or someone else signed in: nothing of the last person's stays.
alsoClear(() => {
  for (const [pictureId, file] of [...files]) drop(pictureId, file);
  put(none);
});

// ---- For the screens -----------------------------------------------------------

// Loads the list and keeps it fresh (AppShell).
export function useLoadProfilePictures() {
  const { data } = useQuery({ queryKey: KEY, queryFn: profilePicturesApi.list }, queryClient);
  useEffect(() => { if (data) put(data); }, [data]);
  useEffect(() => () => put(none), []);
}

// A person's picture as an <img> address while there is one to show: null
// shows their initials. `failed` is for a file the browser can't draw.
export function usePicture(userId: string | null | undefined): { url: string; failed: () => void } | null {
  const pictureId = useSyncExternalStore(subscribe, () => (userId && current.show && current.pictures[userId]) || null);
  useEffect(() => (pictureId ? hold(pictureId) : undefined), [pictureId]);
  const url = useSyncExternalStore(subscribe, () => (pictureId && files.get(pictureId)?.url) || null);
  const failed = useCallback(() => {
    const file = pictureId ? files.get(pictureId) : undefined;
    if (!file?.url) return;
    URL.revokeObjectURL(file.url);
    file.url = null;
    emit();
  }, [pictureId]);
  return url ? { url, failed } : null;
}

// Whether someone has a picture, whatever this person chose to see.
export const useHasPicture = (userId: string) => useSyncExternalStore(subscribe, () => Boolean(current.pictures[userId]));

// The Show Profile Pictures setting: it applies at once and is saved; one that
// can't be saved goes back.
export function useShowPictures(): [boolean, (show: boolean) => Promise<void>] {
  const show = useSyncExternalStore(subscribe, () => current.show);
  const choose = async (next: boolean) => {
    const before = current.show;
    put({ ...current, show: next });
    try {
      await optimisticSetting<ProfilePictures>(KEY, (now) => ({ ...now, show: next }), () => profilePicturesApi.show(next));
    } catch (error) {
      if (current.show === next) put({ ...current, show: before });
      throw error;
    }
  };
  return [show, choose];
}

// A change made here shows in every circle at once. The new picture is the one
// just sent, so it isn't fetched back.
function changed(userId: string, pictureId: string | null) {
  const { [userId]: old, ...rest } = current.pictures;
  void old;
  const next = { ...current, pictures: pictureId ? { ...rest, [userId]: pictureId } : rest };
  showSaved(KEY, next);
  put(next);
}
export async function uploadPicture(userId: string, picture: Blob) {
  const { pictureId } = await profilePicturesApi.upload(userId, picture);
  if (pictureId) {
    const file: File = { url: URL.createObjectURL(picture), holders: 0 };
    files.set(pictureId, file);
    letGoLater(pictureId, file);
  }
  changed(userId, pictureId);
}
export async function removePicture(userId: string) {
  await profilePicturesApi.remove(userId);
  changed(userId, null);
}
