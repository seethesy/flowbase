import { useLayoutEffect, useState, useSyncExternalStore } from "react";

// The title the page's fixed header shows now, so a table's header
// bar can stay hidden when it only repeats it, and a phone's top bar can name
// the page with it. The header registers its words before paint; the most
// recently mounted header is the page's.
let titles: { owner: object; text: string }[] = [];
// The title a phone's top bar shows in full now; "" while it shows none, or cuts it.
let inTopBar = "";
const listeners = new Set<() => void>();
const current = () => titles.at(-1)?.text ?? "";
const shownInTopBar = () => inTopBar;
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePageTitleText(): string {
  return useSyncExternalStore(subscribe, current, current);
}

// The top bar says which title it shows in full.
export function showInTopBar(text: string) {
  if (text === inTopBar) return;
  inTopBar = text;
  notify();
}

// Registers a header's title. True while a phone's top bar shows the same words
// in full, so the header doesn't repeat them.
export function usePageTitle(text: string): boolean {
  const [owner] = useState(() => ({}));
  const top = useSyncExternalStore(subscribe, shownInTopBar, shownInTopBar);
  useLayoutEffect(() => {
    titles = [...titles.filter((entry) => entry.owner !== owner), { owner, text }];
    notify();
    return () => {
      titles = titles.filter((entry) => entry.owner !== owner);
      notify();
    };
  }, [owner, text]);
  return text !== "" && top === text;
}

const words = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// A table name repeats the page title when the title already says it, word for
// word: "Invoices" on Invoices, "Inventory" on Master inventory.
export function repeatsTitle(name: string, title: string): boolean {
  const named = words(name);
  const titled = words(title);
  if (!named.length || named.length > titled.length) return false;
  return titled.some((_, start) => named.every((word, index) => titled[start + index] === word));
}
