import { useCallback, useState } from "react";
import { usePermissions } from "../../app/permissions";
import { cardFoldKey, readFolded, writeFolded } from "../../components/shared/card-fold";

// Collapsed rows on the staffing sheet. Every row starts open; once a
// person collapses or opens one, this device remembers that for them, per
// event, in the same storage as folded cards. Collapse all and Expand all
// set every listed row, replacing those choices.

const PAGE_KEY = "staffing.schedule";
const rowKey = (eventId: string) => `sheet-row.${eventId}`;

export type SheetRowFolds = {
  collapsed: (eventId: string) => boolean;
  set: (eventIds: string[], collapsed: boolean) => void;
  // The rows the sheet lists now, which Collapse all and Expand all act on;
  // empty while it shows no rows that collapse (one person's shifts).
  listed: string[];
  list: (eventIds: string[]) => void;
};

export function useSheetRowFolds(): SheetRowFolds {
  const { actor } = usePermissions();
  const userId = actor?.userId ?? null;
  // This visit's choices, by person and event; anything else is read from storage.
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [listed, setListed] = useState<string[]>([]);
  const collapsed = (eventId: string) =>
    choices[`${userId}:${eventId}`] ?? (userId ? readFolded(cardFoldKey(userId, PAGE_KEY, rowKey(eventId))) : null) ?? false;
  const set = useCallback((eventIds: string[], value: boolean) => {
    setChoices((current) => ({ ...current, ...Object.fromEntries(eventIds.map((eventId) => [`${userId}:${eventId}`, value])) }));
    if (userId) for (const eventId of eventIds) writeFolded(cardFoldKey(userId, PAGE_KEY, rowKey(eventId)), value);
  }, [userId]);
  const list = useCallback((eventIds: string[]) => {
    setListed((current) => (current.join(",") === eventIds.join(",") ? current : eventIds));
  }, []);
  return { collapsed, set, listed, list };
}
