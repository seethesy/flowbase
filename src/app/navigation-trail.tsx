import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { breadcrumbTrail, matchNavigation, pageHiddenFrom } from "./navigation";
import { usePermissions } from "./permissions";
import { FOLD_ALL_RANK, FoldAllSlot } from "../components/shared/card-fold";

export type TrailEntry = { to: string; label: string };
const storageKey = "flowbase.navigation-trail";
// How long a click's source page waits for the navigation it may cause.
export const PENDING_TRAIL_MS = 10_000;
const Context = createContext<TrailEntry[]>([]);

// Longer than `most`: the first two and the last two, with null for the
// collapsed middle ("…").
export function collapseTrail<T>(entries: T[], most = 5): (T | null)[] {
  return entries.length <= most ? entries : [...entries.slice(0, 2), null, ...entries.slice(-2)];
}

export function NavigationTrail({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { actor } = usePermissions();
  const path = `${location.pathname}${location.search}`;
  const pending = useRef<TrailEntry[] | null>(null);
  const [entries, setEntries] = useState<TrailEntry[]>(() => {
    // A direct address starts fresh; a reload restores only its own page.
    try {
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as { path: string; entries: TrailEntry[] } | null;
      return navigation?.type === "reload" && saved?.path === path ? saved.entries : [];
    } catch { return []; }
  });
  const previous = useRef(path);
  useEffect(() => {
    if (previous.current === path) return;
    previous.current = path;
    const saved = (location.state as { navigationTrail?: TrailEntry[] } | null)?.navigationTrail;
    // A heading's own tab page (a list such as Clients) starts a new trail,
    // as a sidebar click does: the trail never leads into a list page, so a
    // record just archived from its page isn't left in it.
    const top = matchNavigation(location.pathname);
    const next = top?.prefix === location.pathname ? [] : pending.current ?? saved ?? [];
    pending.current = null;
    setEntries(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify({ path, entries: next })); } catch { /* storage unavailable */ }
    // Record the trail on this history entry without issuing a second route
    // transition. Legacy routes may be redirecting at the same time.
    const state = window.history.state as { usr?: Record<string, unknown> } | null;
    if (state) {
      const usr = { ...state.usr };
      if (next.length) usr.navigationTrail = next;
      else delete usr.navigationTrail;
      window.history.replaceState({ ...state, usr }, "");
    }
  }, [path, location.pathname, location.state]);
  // A creation form ("…/new") is left behind once saved: it never becomes a
  // page to go back to, so the trail stays as it was before it.
  const creating = /\/new$/.test(location.pathname);
  const currentEntries = (): TrailEntry[] => {
    if (creating) return entries;
    const base = entries.length ? entries : breadcrumbTrail(location.pathname, actor).slice(1, -1)
      .filter((crumb) => crumb.to).map((crumb) => ({ to: crumb.to!, label: crumb.label }));
    const match = matchNavigation(location.pathname);
    if (match && pageHiddenFrom(match, actor)) return [];
    const fallback = breadcrumbTrail(location.pathname, actor).at(-1)?.label ?? "Page";
    // A title edited where it stands (a note's) is an input in the heading.
    const heading = document.querySelector("#main-content h1");
    const label = match?.tab.to === location.pathname ? match.tab.name
      : heading?.textContent?.trim() || heading?.querySelector("input")?.value.trim() || fallback;
    return [...base, { to: path, label }];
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
  return <Context.Provider value={entries}><div className="navigation-trail-root" onClickCapture={capture}>{children}</div></Context.Provider>;
}

function locationOrigin() { return window.location.origin; }
export const useNavigationTrail = () => useContext(Context);

export function TrailBackLink({ to, children, actions, className = "back-link" }: { to: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  const trail = useNavigationTrail();
  const previous = trail.at(-1);
  // The back arrow's row also holds the fold-all control, at its right end.
  return <div className="page-top-row">
    <Link className={className} to={previous?.to ?? to}>{previous ? `← ${previous.label}` : children}</Link>
    {actions && <span className="page-top-row-actions">{actions}</span>}
    <FoldAllSlot rank={FOLD_ALL_RANK.backLink} />
  </div>;
}
