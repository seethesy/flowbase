import { useEffect, useRef, useState } from "react";
import { barCountStep, fitsCountStep, type CountLine, type StockCount } from "../../../shared/inventory";
import { countsApi } from "../../services/core";

// What a person types in a stock count, held for the whole count and not by each
// row: a quantity stays when a filter takes its row off the page, and one that
// couldn't be saved (no signal in the storage room) is also kept on this device
// until it is, so leaving the page doesn't lose it.

export type CountEntry = {
  quantity: string;
  reason: string;
  // The saved count the person was looking at: none, or the one of this time.
  countedAt: string | null;
  typedAt: number;
  state: "typed" | "saving" | "saved";
  error?: string;
};
type Entries = Record<string, CountEntry>;

const savedReason = (line: CountLine) => (line.counted && line.counted.reason !== "Count" ? line.counted.reason : "");
// Whether the line shows this entry's save, or one after it.
const shows = (line: CountLine, entry: CountEntry) =>
  Boolean(line.counted) && Date.parse(line.counted!.countedAt) >= Date.parse(entry.countedAt ?? line.counted!.countedAt);
// What a row's box and its reason show.
export const entryOf = (line: CountLine, entry: CountEntry | undefined) =>
  entry && (entry.state !== "saved" || !shows(line, entry))
    ? { quantity: entry.quantity, reason: entry.reason }
    : { quantity: line.counted ? String(line.counted.quantity) : "", reason: savedReason(line) };

// Beer and wine count to the nearest 0.5, liquor to the nearest 0.25.
export const countRounding = (line: CountLine) => (line.subtype === "bar" ? barCountStep(line.category) : null);

// ---- Kept on this device -------------------------------------------------------
const entriesKey = (userId: string, countId: string) => `flowbase.stock-count.${userId}.${countId}.typed`;
// A quantity nobody saved within a day says nothing about the shelf any more.
const KEEP_MS = 24 * 60 * 60 * 1000;
function readEntries(key: string, lines: readonly CountLine[]): Entries {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, Partial<CountEntry>>;
    return Object.fromEntries(lines.flatMap((line) => {
      const entry = kept[line.itemId];
      // Counted again since, by anyone: the newer count stands.
      if (typeof entry?.quantity !== "string" || typeof entry.typedAt !== "number" || Date.now() - entry.typedAt > KEEP_MS ||
        (entry.countedAt ?? null) !== (line.counted?.countedAt ?? null)) return [];
      return [[line.itemId, { quantity: entry.quantity, reason: String(entry.reason ?? ""), countedAt: entry.countedAt ?? null,
        typedAt: entry.typedAt, state: "typed" } satisfies CountEntry]];
    }));
  } catch {
    return {};
  }
}
function writeEntries(key: string, entries: Entries) {
  const unsaved = Object.entries(entries).filter(([, entry]) => entry.state !== "saved" && entry.quantity.trim() !== "");
  try {
    if (unsaved.length) window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(unsaved)));
    else window.localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: what is typed lasts until the page is left.
  }
}

// ---- The count's entries ---------------------------------------------------------
// Of two copies of a count, each line as it was counted last. Answers to saves
// made close together can arrive in any order.
export const newestLines = (shown: StockCount, answer: StockCount): StockCount => ({
  ...answer,
  lines: answer.lines.map((line) => {
    const before = shown.lines.find((each) => each.itemId === line.itemId)?.counted;
    return before && (!line.counted || Date.parse(before.countedAt) > Date.parse(line.counted.countedAt))
      ? shown.lines.find((each) => each.itemId === line.itemId)! : line;
  }),
});

export function useCountEntries(userId: string, count: StockCount, update: (change: (shown: StockCount) => StockCount) => void) {
  const key = entriesKey(userId, count.id);
  const [entries, setEntries] = useState(() => (count.status === "open" ? readEntries(key, count.lines) : {}));
  // The newest entries, also for an answer that arrives after the page is left.
  const latest = useRef(entries);
  const saves = useRef(new Map<string, Promise<void>>());
  const put = (itemId: string, entry: CountEntry | null) => {
    const next = { ...latest.current };
    if (entry) next[itemId] = entry;
    else delete next[itemId];
    latest.current = next;
    writeEntries(key, next);
    setEntries(next);
  };
  const type = (line: CountLine, change: { quantity?: string; reason?: string }) =>
    put(line.itemId, {
      ...entryOf(line, latest.current[line.itemId]), ...change,
      countedAt: line.counted?.countedAt ?? null, typedAt: Date.now(), state: "typed",
    });

  const send = async (line: CountLine, entry: CountEntry) => {
    const fail = (error: string) => {
      // Typed again meanwhile: that is what the row is about now.
      const now = latest.current[line.itemId];
      if (now?.typedAt === entry.typedAt && now.quantity === entry.quantity) put(line.itemId, { ...entry, state: "typed", error });
    };
    const amount = Number(entry.quantity);
    const rounding = countRounding(line);
    if (Number.isNaN(amount) || amount < 0) return fail("Enter the quantity you counted.");
    if (!fitsCountStep(amount, rounding)) return fail(`Round to the nearest ${rounding}.`);
    if (line.counted && line.counted.quantity === amount && savedReason(line) === entry.reason) return put(line.itemId, null);
    put(line.itemId, { ...entry, state: "saving", error: undefined });
    try {
      const answer = await countsApi.saveLine(count.id, { itemId: line.itemId, quantity: amount, reason: entry.reason });
      update((shown) => newestLines(shown, answer));
      const now = latest.current[line.itemId];
      const countedAt = answer.lines.find((each) => each.itemId === line.itemId)?.counted?.countedAt ?? null;
      // Typed again meanwhile: that quantity is still to be saved, over this count.
      if (now) put(line.itemId, { ...now, countedAt, state: now.state === "saving" ? "saved" : now.state });
    } catch (cause) {
      fail((cause as Error).message);
    }
  };
  // Saves what is typed for a line; nothing when nothing is. A line's saves follow
  // each other, so the last quantity typed is the one that stays.
  const save = (line: CountLine): Promise<void> => {
    const entry = latest.current[line.itemId];
    const before = saves.current.get(line.itemId);
    if (!entry || entry.state !== "typed") return before ?? Promise.resolve();
    // An emptied box takes nothing back: the saved count shows again.
    if (entry.quantity.trim() === "") {
      put(line.itemId, null);
      return before ?? Promise.resolve();
    }
    const saving = (before ?? Promise.resolve()).then(() => {
      const now = latest.current[line.itemId];
      return now?.state === "typed" ? send(line, now) : undefined;
    });
    saves.current.set(line.itemId, saving);
    return saving;
  };
  // Saves whatever still isn't saved, and answers the lines that can't be.
  const saveAll = async (lines: readonly CountLine[]) => {
    await Promise.all(lines.map(save));
    return lines.filter((line) => {
      const entry = latest.current[line.itemId];
      return entry && entry.state !== "saved";
    });
  };

  // What an earlier visit couldn't save is tried again when the count opens.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    for (const line of count.lines) if (latest.current[line.itemId] && line.canCount) void save(line);
  });
  return { entries, type, save, saveAll };
}
export function forgetCountEntries(userId: string, countId: string) {
  try {
    window.localStorage.removeItem(entriesKey(userId, countId));
  } catch {
    // Storage blocked: nothing was kept.
  }
}
