// The Admin's arrangement of the sidebar headings and the tabs under them:
// order, names of custom headings and tabs, removed (hidden for
// everyone) built-ins and deleted custom ones. One document for the whole app,
// stored with the page layouts under a reserved key (no table of its own),
// saved by the live-edit Save. With no document the navigation is the code's.
// No schemas here, so the browser's first load stays small (the schema is in
// navigation-layout-schema.ts).

import type { NavIconName } from "./nav-icon-names";

export const NAV_LAYOUT_KEY = "app.navigation";
export const NAV_LAYOUT_VERSION = 1;

export type NavRemoval = { at: string; by: string };
export type NavLayoutTab = {
  id: string;
  // A custom tab's name; a built-in tab's name is its live wording (nav.<copyId>).
  name?: string;
  custom?: true;
  // A built-in removed for everyone (restorable); a custom one deleted (restorable).
  removed?: NavRemoval;
  // The icon chosen in Company settings › Navigation (none: the built-in one).
  icon?: NavIconName;
  // A built-in tab moved under another heading names its own heading
  // here. Its page, wording and "Who sees this" key stay its home heading's.
  from?: string;
};
export type NavLayoutGroup = NavLayoutTab & { tabs: NavLayoutTab[] };
export type NavLayoutDoc = { version: typeof NAV_LAYOUT_VERSION; groups: NavLayoutGroup[] };

// The code's navigation as the document needs it: ids in order.
// An untabbed one is a page with no tab until the document names it.
export type CodeNav = { copyId: string; tabs: { copyId: string; untabbed?: true }[] }[];

export const emptyNavLayout = (): NavLayoutDoc => ({ version: NAV_LAYOUT_VERSION, groups: [] });

// A custom tab's page: a blank grid page at /<heading>/p/<tab>,
// whose layout is saved under custom.<heading>.<tab>.
export const customTabPath = (groupId: string, tabId: string) => `/${groupId}/p/${tabId}`;
export const customTabPageKey = (groupId: string, tabId: string) => `custom.${groupId}.${tabId}`;

// An id from a name: lowercase words joined by hyphens, unique among `taken`.
export function navSlug(name: string, taken: Iterable<string>): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "page";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

// The arrangement in force: the document's headings and tabs in its order,
// then any heading or tab the code has that the document doesn't name, at the
// end of its place (code added later), except pages without a tab. Ids the code no longer has are dropped,
// unless custom. Each entry says whether it is custom or removed.
export type MergedTab = { id: string; name?: string; custom: boolean; removed: NavRemoval | null; icon?: NavIconName; from?: string };
export type MergedGroup = MergedTab & { tabs: MergedTab[] };
// A built-in tab's own key, wherever it sits: "<home heading>.<tab>".
export const homeKey = (groupId: string, tab: { id: string; from?: string }) => `${tab.from ?? groupId}.${tab.id}`;
export function mergeNav(code: CodeNav, doc: NavLayoutDoc | null): MergedGroup[] {
  const tab = (entry: NavLayoutTab, groupId: string): MergedTab => ({
    id: entry.id,
    name: entry.name,
    custom: Boolean(entry.custom),
    removed: entry.removed ?? null,
    ...(entry.icon ? { icon: entry.icon } : {}),
    ...(!entry.custom && entry.from && entry.from !== groupId ? { from: entry.from } : {}),
  });
  const builtinTab = (key: string) => {
    const dot = key.indexOf(".");
    return code.find((group) => group.copyId === key.slice(0, dot))?.tabs.some((t) => t.copyId === key.slice(dot + 1)) ?? false;
  };
  const groups: MergedGroup[] = [];
  // Built-in tabs already placed (under any heading), by home key.
  const placed = new Set<string>();
  for (const entry of doc?.groups ?? []) {
    const builtin = code.find((group) => group.copyId === entry.id);
    if (!entry.custom && !builtin) continue;
    if (groups.some((group) => group.id === entry.id)) continue;
    const tabs: MergedTab[] = [];
    for (const each of entry.tabs) {
      const merged = tab(each, entry.id);
      if (merged.custom) {
        if (tabs.some((t) => t.custom && t.id === each.id)) continue;
      } else {
        const key = homeKey(entry.id, merged);
        if (!builtinTab(key) || placed.has(key)) continue;
        placed.add(key);
      }
      tabs.push(merged);
    }
    groups.push({ ...tab(entry, entry.id), tabs });
  }
  for (const group of code)
    if (!groups.some((g) => g.id === group.copyId))
      groups.push({ id: group.copyId, custom: false, removed: null, tabs: [] });
  // Built-in tabs no heading names go home, at the end (code added later).
  for (const group of code) {
    const home = groups.find((g) => g.id === group.copyId)!;
    for (const codeTab of group.tabs)
      if (!codeTab.untabbed && !placed.has(`${group.copyId}.${codeTab.copyId}`)) home.tabs.push({ id: codeTab.copyId, custom: false, removed: null });
  }
  return groups;
}

// The pages of a built-in heading that have no tab in an arrangement: its
// untabbed pages no heading has been given.
export function untabbedPages(code: CodeNav, groups: MergedGroup[], groupId: string): string[] {
  const placed = new Set(groups.flatMap((group) => group.tabs.filter((tab) => !tab.custom).map((tab) => homeKey(group.id, tab))));
  return (code.find((group) => group.copyId === groupId)?.tabs ?? [])
    .filter((tab) => tab.untabbed && !placed.has(`${groupId}.${tab.copyId}`))
    .map((tab) => tab.copyId);
}

// The document for an arrangement (what the editor saves).
export function navDocOf(groups: MergedGroup[]): NavLayoutDoc {
  const entry = (each: MergedTab): NavLayoutTab => ({
    id: each.id,
    ...(each.custom ? { custom: true as const, name: each.name ?? each.id } : {}),
    ...(each.removed ? { removed: each.removed } : {}),
    ...(each.icon ? { icon: each.icon } : {}),
    ...(each.from && !each.custom ? { from: each.from } : {}),
  });
  return { version: NAV_LAYOUT_VERSION, groups: groups.map((group) => ({ ...entry(group), tabs: group.tabs.map(entry) })) };
}

// The tab already holding the key a new or renamed tab of the
// Admin's own would take under `groupId` (`<heading>.<id>`), with the heading
// it sits under now; null when the key is free. A built-in tab keeps its own
// heading's key wherever it sits (Invoices moved under Events still holds
// sales.invoices). `self` is the custom tab being renamed: its own id is free.
export function tabKeyClash(groups: MergedGroup[], groupId: string, id: string, self?: string): { group: MergedGroup; tab: MergedTab } | null {
  for (const group of groups)
    for (const tab of group.tabs)
      if (tab.custom ? group.id === groupId && tab.id === id && tab.id !== self : homeKey(group.id, tab) === `${groupId}.${id}`) return { group, tab };
  return null;
}

// Every built-in heading and tab key of the code ("sales",
// "sales.invoices"): what the server's layout check knows.
export const builtinNavKeys = (code: CodeNav) =>
  new Set(code.flatMap((group) => [group.copyId, ...group.tabs.map((tab) => `${group.copyId}.${tab.copyId}`)]));

// Deleting and renaming the Admin's own tabs, sent with Save to
// POST /api/permissions/navigation-layout/tabs. A rename gives the tab a new
// id (its address and keys) as well as its name.
export type NavTabDelete = { group: string; tab: string };
export type NavTabRename = { group: string; from: string; to: string; name: string };
export type NavTabChanges = { deletes: NavTabDelete[]; renames: NavTabRename[] };

// Every heading and tab key a custom entry adds to the "Who sees this"
// setting (keys: "<heading>" and "<heading>.<tab>").
export function customNavKeys(doc: NavLayoutDoc | null): string[] {
  return (doc?.groups ?? []).flatMap((group) => [
    ...(group.custom ? [group.id] : []),
    ...group.tabs.filter((tab) => tab.custom).map((tab) => `${group.id}.${tab.id}`),
  ]);
}

// Moves one item of a list by `by` places (keyboard or the move buttons).
export function moved<T>(items: T[], index: number, by: number): T[] {
  const to = Math.max(0, Math.min(items.length - 1, index + by));
  if (to === index) return items;
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
}
