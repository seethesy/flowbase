import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Smile } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { LinesPlaceholder, Button, SearchInput } from "../../components/shared";
import type { EmojiGroup } from "./emoji-data";

// The composer's emoji library: a button right of the message box
// opens tabs of common emoji, a search by name and a Recent row (the last 16
// used, kept per browser). Clicking one puts it at the cursor. Typing `:` and
// two letters (`:th`) suggests matching emoji under the box; Enter inserts the
// first. The list loads only when the picker first opens (emoji-data.ts).

const RECENT_KEY = "flowbase.emoji.recent";
const RECENT_MAX = 16;
type EmojiData = typeof import("./emoji-data");
let loaded: Promise<EmojiData> | undefined;
export const loadEmoji = () => (loaded ??= import("./emoji-data"));

export function recentEmoji(): string[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((each): each is string => typeof each === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
export function rememberEmoji(emoji: string) {
  const next = [emoji, ...recentEmoji().filter((each) => each !== emoji)].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembered; the picker still works for this visit.
  }
  return next;
}

// Puts `text` at the box's cursor (replacing a selection) and reports the new
// value and cursor position.
export function insertAtCursor(box: HTMLTextAreaElement, text: string): { value: string; cursor: number } {
  const start = box.selectionStart ?? box.value.length;
  const end = box.selectionEnd ?? start;
  const value = `${box.value.slice(0, start)}${text}${box.value.slice(end)}`;
  return { value, cursor: start + text.length };
}

// The `:xx` shortcode being typed just before the cursor, if any.
export function shortcodeAt(value: string, cursor: number): { start: number; query: string } | null {
  const before = value.slice(0, cursor);
  const match = /(^|\s):([a-z][a-z0-9_+-]*)$/i.exec(before);
  if (!match || match[2].length < 2) return null;
  return { start: cursor - match[2].length - 1, query: match[2] };
}

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<EmojiData | null>(null);
  const [tab, setTab] = useState("recent");
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const searchPlaceholder = useCopy("messages.emoji.search", "Search emoji");
  useEffect(() => {
    if (!open) return;
    const remembered = recentEmoji();
    setRecent(remembered);
    // Recent first when there is something in it; otherwise the first group.
    setTab(remembered.length ? "recent" : "smileys");
    setSearch("");
    void loadEmoji().then(setData);
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const groups: EmojiGroup[] = data?.emojiGroups ?? [];
  const results = useMemo(() => (data && search.trim().length >= 2 ? data.searchEmoji(search, 60) : null), [data, search]);
  const pick = (emoji: string) => {
    setRecent(rememberEmoji(emoji));
    onPick(emoji);
  };
  const shown: [string, string][] | null = results
    ? results.map((each) => [each.emoji, each.names])
    : tab === "recent"
      ? recent.map((emoji) => [emoji, emoji])
      : (groups.find((group) => group.key === tab)?.emoji ?? null);
  return (
    <div className="emoji-picker" ref={root}>
      <Button type="button" variant="ghost" size="icon" aria-label="Add Emoji" aria-expanded={open} className="emoji-button"
        onClick={() => setOpen((value) => !value)}>
        <Smile size={18} aria-hidden="true" />
      </Button>
      {open && (
        <div className="emoji-panel" role="dialog" aria-label="Emoji">
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="messages.emoji.search" className="emoji-search" />
          {!results && (
            <div className="emoji-tabs" role="tablist" aria-label="Emoji Groups">
              <button type="button" role="tab" aria-selected={tab === "recent"} className={tab === "recent" ? "is-active" : undefined} onClick={() => setTab("recent")}>
                <T id="messages.emoji.recent">Recent</T>
              </button>
              {groups.map((group) => (
                <button key={group.key} type="button" role="tab" aria-selected={tab === group.key} className={tab === group.key ? "is-active" : undefined}
                  onClick={() => setTab(group.key)}>
                  <T id={`messages.emoji.group.${group.key}`}>{group.label}</T>
                </button>
              ))}
            </div>
          )}
          {!data ? (
            <LinesPlaceholder lines={3} />
          ) : shown && shown.length ? (
            <div className="emoji-grid" role="listbox" aria-label={results ? "Matching Emoji" : "Emoji"}>
              {shown.map(([emoji, names]) => (
                <button key={emoji} type="button" role="option" aria-selected={false} aria-label={emoji} title={names === emoji ? undefined : names}
                  onClick={() => pick(emoji)}>
                  {emoji}
                </button>
              ))}
            </div>
          ) : (
            <p className="muted emoji-empty">
              {results ? <T id="messages.emoji.no-match">No emoji match.</T> : <T id="messages.emoji.no-recent">Emoji you use show here.</T>}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// The `:xx` suggestions under the composer. The composer calls
// `apply` from its own key handling: Enter takes the first suggestion.
export function useEmojiSuggestions(box: RefObject<HTMLTextAreaElement | null>, value: string, cursor: number) {
  const [data, setData] = useState<EmojiData | null>(null);
  const code = shortcodeAt(value, cursor);
  useEffect(() => {
    if (code && !data) void loadEmoji().then(setData);
  }, [code, data]);
  const suggestions = useMemo(() => (code && data ? data.searchEmoji(code.query, 8) : []), [code, data]);
  const replaceWith = (emoji: string): { value: string; cursor: number } | null => {
    const field = box.current;
    if (!code || !field) return null;
    const next = `${value.slice(0, code.start)}${emoji}${value.slice(cursor)}`;
    rememberEmoji(emoji);
    return { value: next, cursor: code.start + emoji.length };
  };
  return { active: Boolean(code), suggestions, replaceWith };
}
