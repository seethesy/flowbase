import type { Actor } from "../../shared/access";
import { can } from "../../shared/policy";
import { copySlug, type CopyOverrides } from "../../shared/copy";
import { SEARCH_MIN_LENGTH } from "../../shared/search";
import { companySettingsLink, myProfileLink, myTemplatesLink } from "../../shared/settings-tabs";
import { keepsOwnTemplates } from "../../shared/visibility";
import { arrangedGroups, navKey, otherPages, settingsViewOf, visiblePlaces } from "./navigation";
import { settingsPages, settingsPagesOf } from "./settings-pages";

// The app's pages, as search offers them: every tab the person sees, every page
// they may open that has no tab, Clients and Venues (views of Network), the
// pages at the foot of the sidebar, Settings' other tabs, Company Settings'
// sub-tabs, and its Staff page by its two buttons. Names are the ones on screen,
// an Admin's changes included.

export type SearchPage = {
  to: string;
  name: string;
  // Where it sits: its heading or the workspace.
  place: string;
  // Found by its place's name too: a heading's Overview ("Kitchen").
  opensPlace?: boolean;
};

// The buttons that add a person, by their wording keys.
const addPeople = [["settings.staff.invite-user", "Invite User"], ["settings.staff.create-staff", "Create Staff"]] as const;

export function searchablePages(actor: Actor | null, names: CopyOverrides): SearchPage[] {
  if (!actor) return [];
  const named = (copyId: string, fallback: string) => names[navKey(copyId)] ?? fallback;
  // A view's name is its tab's wording on the page that holds it.
  const viewName = (copyKey: string, name: string) => names[`${copyKey}.tab.${copySlug(name)}`];
  const pages: SearchPage[] = [];
  for (const group of arrangedGroups()) {
    const place = group.custom ? group.name : named(group.copyId, group.name);
    for (const tab of visiblePlaces(group, actor)) {
      const name = tab.custom ? tab.name : named(tab.copyId, tab.name);
      pages.push({ to: tab.to, name, place, ...(tab.copyId === "overview" ? { opensPlace: true } : {}) });
      const inside = `${place} › ${name}`;
      // Company settings' tabs that hold several pages: each page but the one
      // that has the tab's own name.
      const view = settingsViewOf(group, tab);
      for (const page of view ? settingsPagesOf(view, actor) : [])
        if (page !== view) pages.push({ to: companySettingsLink(page), name: viewName(`settings.${view}`, settingsPages[page].name) ?? settingsPages[page].name, place: inside });
      if (view === "staff") for (const [copyId, button] of addPeople) pages.push({ to: tab.to, name: names[copyId] ?? button, place: inside });
      if (tab.to !== "/sales/network") continue;
      if (can(actor, "clients.read")) pages.push({ to: "/sales/network?view=clients", name: viewName("sales.network", "Clients") ?? "Clients", place });
      if (can(actor, "venues.read")) pages.push({ to: "/sales/network?view=venues", name: viewName("sales.network", "Venues") ?? "Venues", place });
    }
  }
  const workspace = named("workspace", "Workspace");
  for (const [to, { copyId, label }] of Object.entries(otherPages)) pages.push({ to, name: named(copyId, label), place: workspace });
  const settings = named("settings", "Settings");
  pages.push({ to: myProfileLink, name: viewName("settings.my-settings", "Profile") ?? "Profile", place: settings });
  if (keepsOwnTemplates(actor))
    pages.push({ to: myTemplatesLink, name: viewName("settings.my-settings", "My Templates") ?? "My Templates", place: settings });
  return pages;
}

const wordsOf = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Whether one change turns `a` into `b`: a letter added, dropped, swapped for
// another, or two neighbours the wrong way round.
function oneTypoApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return (left.length <= 1 && right.length <= 1) || (left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0]);
}

// How a typed word matches a page's word: 2 when the word starts with it, 1
// with one typo in it, 0 not at all. Words under four letters must match as
// typed, and four-letter ones forgive a typo only against the whole word, so
// "past" doesn't find Partners.
function wordScore(typed: string, word: string): number {
  if (word.startsWith(typed)) return 2;
  if (typed.length < 4) return 0;
  if (oneTypoApart(typed, word)) return 1;
  if (typed.length < 5) return 0;
  return [typed.length - 1, typed.length, typed.length + 1].some((length) => oneTypoApart(typed, word.slice(0, length))) ? 1 : 0;
}

// The pages a search finds, best first: every typed word starts a word of the
// page's name, or of its place once the name matches ("sales overview").
export function matchPages(pages: SearchPage[], query: string): SearchPage[] {
  const typed = wordsOf(query);
  if (query.trim().length < SEARCH_MIN_LENGTH || !typed.length) return [];
  const best = (word: string, words: string[]) => Math.max(0, ...words.map((each) => wordScore(word, each)));
  return pages
    .map((page, index) => {
      const name = wordsOf(page.name);
      const place = wordsOf(page.place);
      const byName = typed.map((word) => best(word, name));
      const byPlace = typed.map((word) => best(word, place));
      const named = byName.some(Boolean) || Boolean(page.opensPlace && byPlace.some(Boolean));
      if (!named || typed.some((_, at) => !byName[at] && !byPlace[at])) return null;
      const whole = name.join(" ") === typed.join(" ");
      const clean = byName.every((score) => score === 2);
      const typo = typed.some((_, at) => Math.max(byName[at], byPlace[at]) < 2);
      return { page, index, score: whole ? 3 : clean ? 2 : typo ? 0 : 1 };
    })
    .filter((match) => match !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((match) => match.page);
}
