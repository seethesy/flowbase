import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../services/core";
import { shortcutsSchema, type ShortcutChanges, type ShortcutsSetting } from "../../shared/shortcuts";
import { queryClient } from "./queryClient";
import { applyShortcuts, currentShortcuts } from "./shortcuts";

// The keyboard shortcuts a person changed, saved on their user so they follow
// them to every device (Settings › Keyboard shortcuts).

export const shortcutsApi = {
  get: () => request(shortcutsSchema, "/api/auth/shortcuts"),
  save: (changes: ShortcutChanges) => request(shortcutsSchema, "/api/auth/shortcuts", "PUT", { shortcuts: changes }),
};

const shortcutsKey = ["shortcuts"];
// After sign-in, what is saved on the person's user; the defaults until then,
// so nobody gets the keys of whoever used this browser before (AppShell).
export function useSavedShortcuts() {
  const { data } = useQuery({ queryKey: shortcutsKey, queryFn: shortcutsApi.get, staleTime: Infinity, retry: false }, queryClient);
  useEffect(() => applyShortcuts(data?.shortcuts ?? {}), [data]);
}
// Changes them at once and saves them, one save after the other. A failed save
// throws and puts back what is saved, unless a newer change is on its way.
let last: Promise<unknown> = Promise.resolve();
export async function saveShortcuts(changes: ShortcutChanges): Promise<void> {
  applyShortcuts(changes);
  const sent = last.then(() => shortcutsApi.save(changes));
  last = sent.catch(() => undefined);
  const newest = () => currentShortcuts().changes === changes;
  try {
    const saved = await sent;
    if (newest()) queryClient.setQueryData(shortcutsKey, saved);
  } catch (error) {
    if (newest()) applyShortcuts(queryClient.getQueryData<ShortcutsSetting>(shortcutsKey)?.shortcuts ?? {});
    throw error;
  }
}
