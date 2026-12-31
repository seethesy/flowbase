import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { breadcrumbTrail, matchNavigation, pageBelowTab, pageHiddenFrom } from "./navigation";
import { entryWithCards, leaveOpenCards, RETURN_TO, takeOverReturned } from "./live-edit/carousel/open-cards";
import { useHashLanding } from "./open-card";
import { usePermissions } from "./permissions";
import { FOLD_ALL_RANK, FoldAllSlot } from "../components/shared/card-fold";

// `state` is what the link to the page left on its history entry, so a link back
// to it opens the same page (a lead's own page, from its event's Lead chip).
export type TrailEntry = { to: string; label: string; state?: Record<string, unknown> };
const storageKey = "flowbase.navigation-trail";
// How long a click's source page waits for the navigation it may cause.
export const PENDING_TRAIL_MS = 10_000;
const Context = createContext<TrailEntry[]>([]);
const FromHere = createContext<() => TrailEntry[]>(() => []);
const StandsFor = createContext<(page: string, opens: string) => void>(() => {});

// Longer than `most`: the first two and the last two, with null for the
// collapsed middle ("…").
export function collapseTrail<T>(entries: T[], most = 5): (T | null)[] {
  return entries.length <= most ? entries : [...entries.slice(0, 2), null, ...entries.slice(-2)];
}

// The trail of the page just reached: `source` is the trail its link or button
// left, else the one saved on the history entry. A heading's own tab page (a
// list such as Clients) starts a new trail, as a sidebar click does: the trail
// never leads into a list page, so a record just archived from its page isn't
// left in it. An album is a page below its tab, so it keeps the trail, and
// filtering it is still the same page.
// A page whose own address opens this one (`opens`: a lead's, once it has an
// event) is left out, as its link would only lead back here.
export function trailOnArrival({ from, to, current, source: left, opens }: { from: string; to: string; current: TrailEntry[]; source: TrailEntry[]; opens?: ReadonlyMap<string, string> }): TrailEntry[] {
  const here = to.split("?")[0];
  const source = left.filter((entry) => {
    const page = opens?.get(entry.to.split("?")[0]);
    return !page || !(here === page || here.startsWith(`${page}/`));
  });
  const below = pageBelowTab(to);
  if (below) return below === pageBelowTab(from) ? current : source;
  return matchNavigation(here)?.prefix === here ? [] : source;
}

export function NavigationTrail({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { actor } = usePermissions();
  const path = `${location.pathname}${location.search}`;
  const pending = useRef<TrailEntry[] | null>(null);
  const opens = useRef(new Map<string, string>());
  const standsFor = useCallback((page: string, to: string) => { opens.current.set(page, to); }, []);
  const [entries, setEntries] = useState<TrailEntry[]>(() => {
    // A direct address starts fresh; a reload restores only its own page.
    try {
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as { path: string; entries: TrailEntry[] } | null;
      return navigation?.type === "reload" && saved?.path === path ? saved.entries : [];
    } catch { return []; }
  });
  const previous = useRef(path);
  useEffect(() => leaveOpenCards(location.pathname), [location.pathname]);
  useEffect(takeOverReturned, [location.key]);
  useHashLanding();
  useEffect(() => {
    if (previous.current === path) return;
    const from = previous.current;
    previous.current = path;
    const state = location.state as { navigationTrail?: TrailEntry[]; keepTrail?: boolean } | null;
    const saved = state?.keepTrail ? entries : state?.navigationTrail;
    const next = trailOnArrival({ from, to: path, current: entries, source: pending.current ?? saved ?? [], opens: opens.current });
    pending.current = null;
    setEntries(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify({ path, entries: next })); } catch { /* storage unavailable */ }
    // Record the trail on this history entry without issuing a second route
    // transition. Legacy routes may be redirecting at the same time.
    const entry = window.history.state as { usr?: Record<string, unknown> } | null;
    if (entry) {
      const usr = { ...entry.usr };
      delete usr.keepTrail;
      if (next.length) usr.navigationTrail = next;
      else delete usr.navigationTrail;
      window.history.replaceState({ ...entry, usr }, "");
    }
  }, [path, entries, location.state]);
  // What the page's own link said, without what the trail added to it.
  const linkState = () => {
    const state = { ...(location.state as Record<string, unknown> | null) };
    delete state.navigationTrail;
    delete state.keepTrail;
    delete state[RETURN_TO];
    // On a phone the way back also opens the cards that are open now.
    Object.assign(state, entryWithCards());
    return Object.keys(state).length ? { state } : {};
  };
  // A creation form ("…/new") is left behind once saved: it never becomes a
  // page to go back to, so the trail stays as it was before it.
  const creating = /\/new$/.test(location.pathname);
  const currentEntries = (): TrailEntry[] => {
    if (creating) return entries;
    const below = pageBelowTab(path);
    const base = entries.length ? entries : breadcrumbTrail(location.pathname, actor).slice(1, below ? undefined : -1)
      .map((crumb) => ({ to: crumb.to ?? (below ? location.pathname : ""), label: crumb.label })).filter((crumb) => crumb.to);
    const match = matchNavigation(location.pathname);
    if (match && pageHiddenFrom(match, actor)) return [];
    const fallback = breadcrumbTrail(location.pathname, actor).at(-1)?.label ?? "Page";
    // A title edited where it stands (a note's) is an input in the heading.
    const heading = document.querySelector("#main-content h1");
    const label = match?.tab.to === location.pathname && !below ? match.tab.name
      : heading?.textContent?.trim() || heading?.querySelector("input")?.value.trim() || fallback;
    return [...base, { to: path, label, ...linkState() }];
  };
  const capture = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
    if (!anchor) {
      // Table rows and action buttons often call navigate() instead of using
      // links. Capture their source page before those handlers run.
      if ((event.target as HTMLElement).closest("#main-content")) {
        pending.current = currentEntries();
        // A button that saves first (a dialog's Save) navigates once the server
        // answers, which can take seconds; the source is kept that long. Only a
        // click that hasn't navigated by then is forgotten.
        window.setTimeout(() => { if (previous.current === path) pending.current = null; }, PENDING_TRAIL_MS);
      }
      return;
    }
    if (!anchor || anchor.target === "_blank" || anchor.origin !== locationOrigin()) return;
    const next = new URL(anchor.href).hash.replace(/^#/, "");
    if (!next.startsWith("/")) return;
    if (anchor.closest(".sidebar, .section-tabs")) {
      pending.current = [];
      setEntries([]);
      try { sessionStorage.removeItem(storageKey); } catch { /* storage unavailable */ }
      return;
    }
    if (next === path) return;
    const existing = entries.findIndex((entry) => entry.to === next);
    if (existing >= 0) { pending.current = entries.slice(0, existing); return; }
    pending.current = currentEntries();
  };
  return <Context.Provider value={entries}><FromHere.Provider value={currentEntries}><StandsFor.Provider value={standsFor}>
    <div className="navigation-trail-root" onClickCapture={capture}>{children}</div>
  </StandsFor.Provider></FromHere.Provider></Context.Provider>;
}

function locationOrigin() { return window.location.origin; }
export const useNavigationTrail = () => useContext(Context);
// The state for a navigate() that must lead back to this page however it was
// chosen: a menu's option picked with the keyboard makes no click to capture.
export function useTrailState(): () => { navigationTrail: TrailEntry[] } {
  const fromHere = useContext(FromHere);
  return () => ({ navigationTrail: fromHere() });
}

// A page on show whose address opens another page (`opens`): that page's back
// link never leads to it.
export function useOpensInstead(page: string, opens: string | null) {
  const note = useContext(StandsFor);
  useEffect(() => { if (opens && opens !== page) note(page, opens); }, [note, page, opens]);
}

// The state for a redirect from a page just reached to the one it stands for:
// that page takes over the trail instead of starting a new one.
export const keepTrailState = { keepTrail: true };

// The page's back link: the page they came from, else `to`. `fixed` always leads
// to `to`: a lead's event, which has no other link on the lead's page.
export function TrailBackLink({ to, children, actions, className = "back-link", fixed = false, usage }: { to: string; children: ReactNode; actions?: ReactNode; className?: string; fixed?: boolean; usage?: string }) {
  const trail = useNavigationTrail();
  const previous = fixed ? undefined : trail.at(-1);
  // The back arrow's row also holds the fold-all control, at its right end.
  return <div className="page-top-row">
    <Link className={className} to={previous?.to ?? to} state={previous?.state} data-usage={usage}>{previous ? `← ${previous.label}` : children}</Link>
    {actions && <span className="page-top-row-actions">{actions}</span>}
    <FoldAllSlot rank={FOLD_ALL_RANK.backLink} />
  </div>;
}
