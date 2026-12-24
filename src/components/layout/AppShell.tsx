import { usePermissions } from "../../app/permissions";
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useResource } from "../../app/useResource";
import {
  Navigate,
  Outlet,
  Link,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ArrowLeft,
  Settings,
  CircleHelp,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Menu,
  X,
} from "lucide-react";
import { groupIcon, tabIcon } from "../../app/nav-icons";
import { rememberRecord } from "../../app/last-record";
import { useBackScroll } from "../../app/back-state";
import { DetailDrawer, ErrorText, LoadingSkeleton, RoleText, ToastHost, TopLoadingBar, usePhone } from "../shared";
import { useMediaQuery } from "../shared/use-phone";
import { FOLD_ALL_RANK, FoldAllProvider, FoldAllSlot } from "../shared/card-fold";
import { collapseTrail, NavigationTrail, TrailBackLink, useNavigationTrail, type TrailEntry } from "../../app/navigation-trail";
import { TrackingNotice } from "../TrackingNotice";
import { UpdateNote } from "../UpdateNote";
import { AppUpdateNotice } from "../AppUpdateNotice";
import { GlobalSearch } from "../../features/home/search";
import { NotificationBell } from "../../features/home/notifications";
import { useUnreadMessages } from "../../features/home/messages-badge";
import { useMarketingAnalyticsShown } from "../../features/home/marketing-analytics";
import { useActivityTracking } from "../../app/useActivityTracking";
import { useUsageRecording } from "../../app/useUsageRecording";
import { LiveEditControls, LiveEditLayer } from "../../app/live-edit/live-edit";
import { EditorProvider } from "../../app/live-edit/editor-context";
// The Workspace Builder's shell loads only when an Admin edits.
const EditorShell = lazy(() => import("../../app/live-edit/editor-shell"));
// A help guide's walkthrough or Pick on page, loaded only while one runs.
const GuideOverlay = lazy(() => import("../../features/help/guide-tour").then((module) => ({ default: module.GuideOverlay })));
import { useGuideOverlay } from "../../features/help/guide-state";
import { ActionBar } from "../../features/home/action-bar";
import { PageJump } from "./page-jump";
import { ShortcutActions } from "./shortcut-actions";
import { shortcutTo, useShortcutTitle } from "../../app/shortcuts";
import { T, useCopy, useLiveEdit } from "../../app/copy";
import { useCrmName } from "../../app/crm-name";
import { useAuth } from "../../app/auth";
import {
  arrangedGroups,
  breadcrumbTrail,
  pageBelowTab,
  crumbName,
  firstVisiblePage,
  MARKETING_ANALYTICS_PATH,
  matchNavigation,
  navKey,
  pageHiddenFrom,
  secondaryPages,
  linkFrom,
  tabLink,
  visibleGroups,
  visibleTabs,
  useNavigationVersion,
  type Crumb,
  type NavGroup,
  type NavTab,
} from "../../app/navigation";
import { navHidden, navHiddenBy } from "../../../shared/nav-visibility";
import { companySettingsLink } from "../../../shared/settings-tabs";
import { useSavedAppearance } from "../../app/appearance";
import { chooseSound, useSavedSounds, useSounds } from "../../app/sound-setting";
import { useSavedAnimations } from "../../app/animation-setting";
import { RoundCheck } from "../ui/round-check";
import { entranceReady } from "../../app/entrance";
import { roles } from "../../../shared/access";
import type { SoundSwitch } from "../../../shared/sounds";
// Headings, tabs and crumbs share one key per name (nav.<name>), so an
// edited name reads the same in the sidebar, the tabs and the breadcrumb.
// Navigation links say which heading they came from,
// so the sidebar, tabs and breadcrumb stay on it.
type NavState = { navGroup?: string } | null;
// The page's name for the editor's top bar: the breadcrumb's last step, with
// its record's kind for a page below a record ("Proposal › Edit").
function usePageName() {
  const { pathname, preferredGroup } = useNavMatch();
  const { actor } = usePermissions();
  const [record, page] = breadcrumbTrail(pathname, actor, preferredGroup).slice(-2);
  if (!page) return "This page";
  return record?.record && !page.record ? `${record.label} › ${page.label}` : page.label;
}
function useNavMatch() {
  const location = useLocation();
  const state = location.state as NavState;
  return {
    pathname: location.pathname,
    search: location.search,
    preferredGroup: state?.navGroup,
    match: matchNavigation(location.pathname, state?.navGroup),
  };
}
// A heading's or tab's name: live wording for built-ins, plain text for an
// Admin's own.
function NavName({ item }: { item: { copyId: string; name: string; custom?: boolean } }) {
  return item.custom ? <>{item.name}</> : <T id={navKey(item.copyId)}>{item.name}</T>;
}
// In live edit, a heading or tab hidden from any role, Admin included, shows
// dimmed with a "Hidden" badge.
function useHiddenClass(group: NavGroup, tab?: NavTab) {
  const live = useLiveEdit();
  if (!live.editing) return "";
  const setting = live.navPending ?? navHidden();
  return roles.some((role) => navHiddenBy(setting, role, group.copyId, tab?.copyId)) ? " nav-is-hidden" : "";
}

// The breadcrumb says where the page lives, the same however it was
// reached: Workspace / heading / tab / record. The page's back link, not the
// breadcrumb, names the page someone came from (the navigation trail).
export function Breadcrumbs() {
  useNavigationVersion();
  const { match: here, pathname, search, preferredGroup } = useNavMatch();
  const { actor } = usePermissions();
  const trail = useNavigationTrail();
  const phone = usePhone();
  const crumbs = breadcrumbTrail(`${pathname}${search}`, actor, preferredGroup);
  const name = useRecordName(crumbs.find((crumb) => crumb.record)?.record);
  const fit = useCrumbsFit(`${pathname}${search}\n${name ?? ""}`, !phone);
  const backLabel = useCopy("app-shell.top-header.back", "Back");
  if (phone) {
    // A phone shows a back arrow and the page's name instead of the
    // breadcrumb. The arrow goes where the back link does, the trail's last
    // step, else the nearest parent; a heading's first tab is named after its
    // heading (Events, not Overview).
    const visited = trail.filter((entry) => {
      const match = matchNavigation(entry.to);
      return !match || !pageHiddenFrom(match, actor);
    }).map((entry): Crumb & Pick<TrailEntry, "state"> => ({ label: entry.label, copyId: "trail", to: entry.to, state: entry.state }));
    // An album is a page below its tab: from a direct address its arrow goes to
    // the tab's own page.
    const below = pageBelowTab(`${pathname}${search}`) !== null;
    const steps: (Crumb & Pick<TrailEntry, "state">)[] = visited.length ? [...visited, crumbs.at(-1)!]
      : below ? [...crumbs.slice(0, -1), { ...crumbs.at(-1)!, to: pathname }, crumbs.at(-1)!] : crumbs;
    const back = steps.slice(0, -1).reverse().find((crumb) => crumb.to && (below || crumb.to !== pathname));
    const page = crumbs.length > 2 && crumbs.at(-2)?.to === pathname ? crumbs.at(-2)! : crumbs.at(-1)!;
    return (
      <nav className="breadcrumbs breadcrumbs-phone" aria-label="Breadcrumb">
        {back?.to && <Link className="phone-back" to={linkFrom(here, search, back.to)} state={preferredGroup ? { ...back.state, navGroup: preferredGroup } : back.state}
          aria-label={backLabel} title={back.label}><ArrowLeft size={20} aria-hidden="true" /></Link>}
        <span className="phone-page-name" aria-current="page"><CrumbText crumb={page} name={name} /></span>
      </nav>
    );
  }
  // Too long for the top bar: the middle crumbs collapse to "…".
  const shown = fit.tight ? collapseTrail(crumbs, 4) : crumbs;
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb" ref={fit.ref}>
      {shown.map((crumb, index) => {
        if (!crumb) return <span className="crumb" key={`ellipsis-${index}`} aria-label="Earlier pages">…</span>;
        const label = <CrumbText crumb={crumb} name={name} />;
        return (
          <span className={index === 0 ? "crumb crumb-root" : "crumb"} key={`${index}:${crumb.label}`}>
            {index > 0 && <span className="crumb-separator" aria-hidden="true">/</span>}
            {crumb.to ? (
              <Link to={linkFrom(here, search, crumb.to)} state={preferredGroup ? { navGroup: preferredGroup } : undefined}>
                {label}
              </Link>
            ) : (
              <span aria-current="page">{label}</span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
// A crumb's words: a record's name once it loads (cut to 40 characters, the
// full name on hover), its kind until then; nav wording for the rest.
function CrumbText({ crumb, name }: { crumb: Crumb; name?: string }) {
  if (crumb.record) {
    if (!name) return <>{crumb.label}</>;
    const short = crumbName(name);
    return <span className="crumb-name" title={short === name ? undefined : name}>{short}</span>;
  }
  return crumb.plain ? <>{crumb.label}</> : <T id={navKey(crumb.copyId)}>{crumb.label}</T>;
}
// The record crumb's name, once it loads. The loaders come in only when a
// record page opens.
function useRecordName(record: Crumb["record"]) {
  const loaded = useResource(
    ["crumb-name", record?.kind ?? "", record?.id ?? ""],
    async () => (await import("../../app/record-names")).recordName(record!.kind, record!.id),
    { enabled: Boolean(record) },
  );
  return (record && loaded.data) || undefined;
}
// Whether the breadcrumb, at full length, is too long for the top bar: wider
// than its room, or its last crumb cut short. Measured again when the page, the
// record's name or the top bar's width changes.
function useCrumbsFit(content: string, active: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const [tightFor, setTightFor] = useState<string | null>(null);
  const key = `${content}\n${width}`;
  useEffect(() => {
    const bar = ref.current?.parentElement;
    if (!active || !bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(bar.clientWidth));
    observer.observe(bar);
    return () => observer.disconnect();
  }, [active]);
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!active || !nav || tightFor === key) return;
    const page = nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav.scrollWidth > nav.clientWidth + 1 || (page && page.scrollWidth > page.clientWidth + 1)) setTightFor(key);
  }, [active, tightFor, key]);
  return { ref, tight: tightFor === key };
}
const COLLAPSED_KEY = "flowbase.sidebar.collapsed";
// Remembered per browser. Storage can be unavailable (private mode).
function storedCollapsed() {
  try {
    const stored = window.localStorage.getItem(COLLAPSED_KEY);
    if (stored !== null) return stored === "true";
  } catch {
    // Fall through to the screen-width default.
  }
  return window.innerWidth < 1200;
}
function storeCollapsed(value: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, String(value));
  } catch {
    // Not remembered; the toggle still works for this visit.
  }
}
// The width at which the sidebar opens as a drawer over the page, as in the
// stylesheet (`@media (max-width: 767px)`).
const DRAWER_QUERY = "(max-width: 767px)";
function Sidebar({
  collapsed,
  setCollapsed,
  mobile,
  setMobile,
}: {
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  mobile: boolean;
  setMobile: (v: boolean) => void;
}) {
  const auth = useAuth();
  const { actor } = usePermissions();
  const { match, pathname } = useNavMatch();
  const displayName = auth?.user.name ?? "Profile";
  const collapseName = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const collapseTitle = useShortcutTitle("sidebar", collapseName);
  useNavigationVersion();
  const groups = visibleGroups(actor);
  const crmName = useCrmName();
  const logoAlt = useCopy("app-shell.sidebar.logo-alt", "Events by DMV Cater");
  // On a computer the sidebar's foot is three bordered icon buttons, each
  // named on hover (the first with its shortcut's keys) and to a screen
  // reader: Collapse sidebar (Expand sidebar on the icon rail), Settings and
  // Help. The drawer keeps Settings and Help as links with their words, and
  // has nothing to collapse.
  const drawer = useMediaQuery(DRAWER_QUERY);
  return (
    <>
      {mobile && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        className={`sidebar ${collapsed ? "collapsed" : ""} ${mobile ? "mobile-open" : ""}`}
      >
        <Link className="logo" to="/" onClick={() => setMobile(false)}>
          {/* The business logo, kept square; collapsed, only it shows. */}
          <img className="brand-logo" src="/brand/logo-64.png"
            srcSet="/brand/logo-64.png 1x, /brand/logo-128.png 2x" width={32} height={32} alt={logoAlt} />
          <span className="logo-text" title={crmName}>
            <T id="app-shell.sidebar.flowbase">{"{crmName}"}</T><span className="logo-dot">.</span>
          </span>
        </Link>
        <div className="nav-label sidebar-text"><T id="app-shell.sidebar.workspace">WORKSPACE</T></div>
        <nav className="primary-nav" aria-label="Main">
          {groups.map((shown) => (
            <SidebarHeading key={shown.copyId} shown={shown} active={match?.group.copyId === shown.copyId} collapsed={collapsed} close={() => setMobile(false)} />
          ))}
        </nav>
        <div className="sidebar-bottom">
          <nav className={drawer ? "secondary-nav" : "sidebar-tools"} aria-label="Settings and help">
            {!drawer && (
              <button type="button" className="sidebar-tool" aria-label={collapseName} title={collapseTitle} data-shortcut="sidebar" onClick={() => setCollapsed(!collapsed)}>
                {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              </button>
            )}
            {secondaryPages.map(({ copyId, name, to }) => {
              const Icon = to === "/settings" ? Settings : CircleHelp;
              // An import's page (/settings/imports/…) is Company settings'.
              const active = !match && (pathname === to || pathname.startsWith(`${to}/`));
              // An icon button's name is short: Settings, Help.
              const shown = !drawer && to === "/help" ? "Help" : name;
              return (
                <Link
                  to={to}
                  key={to}
                  title={shown}
                  aria-label={drawer ? undefined : shown}
                  className={[!drawer && "sidebar-tool", active && "active"].filter(Boolean).join(" ") || undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobile(false)}
                >
                  <Icon size={18} />
                  {drawer && (
                    <span className="sidebar-text">
                      <T id={navKey(copyId)}>{name}</T>
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <Link
            to="/profile"
            className="profile"
            onClick={() => setMobile(false)}
          >
            <span className="avatar">
              {displayName.slice(0, 2).toUpperCase()}
            </span>
            <span className="sidebar-text">
              <strong>{displayName}</strong>
              <small>{auth ? <RoleText role={auth.user.role} /> : ""}</small>
            </span>
            <ChevronDown size={15} />
          </Link>
        </div>
      </aside>
    </>
  );
}
// One heading in the sidebar, with its live-edit controls (405, 406).
function SidebarHeading({ shown, active, collapsed, close }: { shown: NavGroup; active: boolean; collapsed: boolean; close: () => void }) {
  const group = arrangedGroups(true).find((each) => each.copyId === shown.copyId) ?? shown;
  const hidden = useHiddenClass(group);
  // The icon chosen in Company settings › Navigation, else the built-in one.
  const Icon = groupIcon(group);
  const { match, search } = useNavMatch();
  const title = useShortcutTitle(shortcutTo(shown.tabs[0].to), shown.name);
  return (
    <>
      <Link
        to={linkFrom(match, search, shown.tabs[0].to)}
        state={{ navGroup: shown.name }}
        title={title}
        // Collapsed, the heading's words are hidden and the tooltip would name it, keys and all.
        aria-label={collapsed && title !== shown.name ? shown.name : undefined}
        className={`${active ? "active" : ""}${hidden}` || undefined}
        aria-current={active ? "page" : undefined}
        onClick={close}
      >
        <Icon size={19} />
        <span className="sidebar-text">
          <NavName item={shown} />
        </span>
        {shown.copyId === "messages" && <MessagesBadge />}
        {hidden && <NavEdit kind="hidden" group={group} />}
      </Link>
      {/* Which roles see a heading is set in Company settings › Navigation. */}
    </>
  );
}
// Unread messages across every conversation, on the Messages heading.
function MessagesBadge() {
  const unread = useUnreadMessages();
  if (!unread) return null;
  return <span className="sidebar-badge" aria-label={`${unread} unread messages`}>{unread > 99 ? "99+" : unread}</span>;
}
function SectionTab({ group, tab, to, active }: { group: NavGroup; tab: NavTab; to: string; active: boolean }) {
  const hidden = useHiddenClass(group, tab);
  // A tab shows an icon only when one was chosen for it.
  const Icon = tabIcon(tab);
  const shortcut = shortcutTo(tab.to);
  const title = useShortcutTitle(shortcut, tab.name);
  return (
    <>
      <Link
        to={to}
        state={{ navGroup: group.name }}
        title={shortcut && title}
        className={`${active ? "active" : ""}${hidden}` || undefined}
        aria-current={active ? "page" : undefined}
      >
        {Icon && <Icon size={14} aria-hidden="true" className="section-tab-icon" />}
        <NavName item={tab} />
        {hidden && <NavEdit kind="hidden" group={group} tab={tab} />}
      </Link>
      {/* Live edit: which roles see this tab. */}
      <NavWhoSees group={group} tab={tab} />
    </>
  );
}
// The current heading's sub-pages, as tabs at the top of the page.
// In live edit they are always shown, with Add tab.
function SectionTabs() {
  useNavigationVersion();
  const { actor, can } = usePermissions();
  const { editing } = useLiveEdit();
  const { match, search } = useNavMatch();
  // Marketing › Analytics is listed once it holds something.
  useMarketingAnalyticsShown(can("marketing.read") && Boolean(match?.group.tabs.some((tab) => tab.to === MARKETING_ANALYTICS_PATH)));
  if (!match) return null;
  const tabs = visibleTabs(match.group, actor);
  if (tabs.length < 2 && !tabs[0]?.alone && !editing) return null;
  return (
    <nav className="section-tabs" aria-label={`${match.group.name} pages`}>
      {tabs.map((tab) => (
        <Fragment key={tab.to}>
          <SectionTab group={match.group} tab={tab} to={tabLink(tab, match.tab, search)} active={tab.to === match.tab.to} />
        </Fragment>
      ))}
    </nav>
  );
}
// The navigation's live-edit "Hidden" badge, loaded only in edit
// mode. Headings and tabs are arranged in Company settings › Navigation.
const NavEditPieces = lazy(() => import("../../app/live-edit/nav-editor").then((module) => ({
  default: ({ group, tab }: { kind: "hidden"; group?: NavGroup; tab?: NavTab }) => <module.HiddenBadge group={group!} tab={tab} />,
})));
function NavEdit(props: { kind: "hidden"; group?: NavGroup; tab?: NavTab }) {
  const { editing } = useLiveEdit();
  if (!editing) return null;
  return (
    <Suspense fallback={null}>
      <NavEditPieces {...props} />
    </Suspense>
  );
}
// What a hidden page shows, loaded only when one is opened.
const HiddenPage = lazy(() =>
  import("../../app/live-edit/nav-visibility-editor").then((module) => ({ default: module.HiddenPage })),
);

// The live-edit "Who sees this" popover, loaded only in edit mode so
// it stays out of the first load.
const NavWhoSeesEditor = lazy(() =>
  import("../../app/live-edit/nav-visibility-editor").then((module) => ({ default: module.NavWhoSees })),
);
function NavWhoSees(props: { group: NavGroup; tab?: NavTab }) {
  const { editing } = useLiveEdit();
  if (!editing) return null;
  return (
    <Suspense fallback={null}>
      <NavWhoSeesEditor {...props} />
    </Suspense>
  );
}

// A direct link to a page the Admin hid from this role (req. 5): an
// empty state with a link to the role's first page. The landing page (/) goes
// straight to that first page. The API still answers by area permissions.
function HiddenPageGuard({ children }: { children: ReactNode }) {
  useNavigationVersion();
  const { actor } = usePermissions();
  const { match, pathname } = useNavMatch();
  if (!actor || !match || !pageHiddenFrom(match, actor)) return <>{children}</>;
  const first = firstVisiblePage(actor);
  if (pathname === "/" && first && first !== "/") return <Navigate to={first} replace />;
  return (
    <Suspense fallback={null}>
      <HiddenPage first={first} />
    </Suspense>
  );
}
// The profile menu's Sound effects and Message sounds switches, saved for the
// person (Settings › Sounds has the same two). A failed save switches it
// back and says so.
function SoundSwitches() {
  const sounds = useSounds();
  const [error, setError] = useState("");
  const toggle = (which: SoundSwitch, on: boolean) => {
    setError("");
    chooseSound(which, on).catch((cause: Error) => setError(cause.message));
  };
  return (
    <>
      <label className="profile-sounds">
        <span><T id="app-shell.top-header.sound-effects">Sound effects</T></span>
        <RoundCheck role="switch" checked={sounds.soundEffects} onChange={(event) => toggle("soundEffects", event.target.checked)} />
      </label>
      <label className="profile-sounds">
        <span><T id="app-shell.top-header.message-sounds">Message sounds</T></span>
        <RoundCheck role="switch" checked={sounds.messageSounds} onChange={(event) => toggle("messageSounds", event.target.checked)} />
      </label>
      <ErrorText message={error} />
    </>
  );
}
function TopHeader({ setMobile }: { setMobile: (v: boolean) => void }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const displayName = auth?.user.name ?? "Profile";
  const navigate = useNavigate();
  const location = useLocation();
  const [global, setGlobal] = useState(false);
  const [profile, setProfile] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const searchTitle = useShortcutTitle("search");
  // The profile menu closes on an outside click, Escape, or navigation.
  useEffect(() => setProfile(false), [location.key, location.pathname]);
  useEffect(() => {
    if (!profile) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setProfile(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfile(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [profile]);
  return (
    <>
      <header className="top-header">
        <button
          className="mobile-menu"
          aria-label="Open navigation"
          onClick={() => setMobile(true)}
        >
          <Menu size={22} />
        </button>
        <Breadcrumbs />
        <div className="header-right">
          <button
            className="global-search-trigger"
            aria-label="Search anything"
            title={searchTitle}
            data-shortcut="search"
            onClick={() => setGlobal(true)}
          >
            <Search size={16} />
            <span><T id="app-shell.top-header.search-anything">Search anything…</T></span>
          </button>
          <NotificationBell />
          <LiveEditControls />
          <div className="menu-wrap" ref={menu}>
            <button
              className="avatar header-avatar"
              aria-label="Open profile menu"
              aria-expanded={profile}
              onClick={() => setProfile(!profile)}
            >
              {displayName.slice(0, 2).toUpperCase()}
            </button>
            {profile && (
              <div className="dropdown profile-dropdown">
                <strong>{displayName}</strong>
                <small>{auth ? <RoleText role={auth.user.role} /> : ""}</small>
                <Link to="/profile" onClick={() => setProfile(false)}>
                  <T id="app-shell.top-header.employee-profile">Employee profile</T>
                </Link>
                {permissions.can("users.manage") && (
                  <Link to={companySettingsLink("staff")} onClick={() => setProfile(false)}>
                    <T id="app-shell.top-header.manage-users">Manage users</T>
                  </Link>
                )}
                <SoundSwitches />
                <button onClick={() => void auth?.signOut()}><T id="app-shell.top-header.sign-out">Sign out</T></button>
              </div>
            )}
          </div>
        </div>
      </header>
      <DetailDrawer
        open={global}
        onClose={() => setGlobal(false)}
        title={<T id="app-shell.top-header.search-your-workspace">Search your workspace</T>}
        description={<T id="app-shell.top-header.find-clients-leads-events-venues">Find pages, clients, leads, events, venues, inventory items, vendors and recipes.</T>}
      >
        <GlobalSearch
          onOpen={(path) => {
            navigate(path);
            setGlobal(false);
          }}
        />
      </DetailDrawer>
    </>
  );
}
export function AppShell() {
  const location = useLocation();
  const dashboardParams = new URLSearchParams(location.search);
  const dashboardRole = dashboardParams.get("dashboardRole");
  const [collapsed, setCollapsedState] = useState(storedCollapsed);
  const [mobile, setMobileState] = useState(false);
  // The sidebar slides only after the person collapses, expands, opens or
  // closes it, so the first load, a reload and starting or ending an edit
  // show it as it is, without motion.
  const [motion, setMotion] = useState(false);
  const [motionEditing, setMotionEditing] = useState(false);
  useActivityTracking();
  // App usage analytics: counts and timings, while the company collects.
  useUsageRecording();
  // The Appearance saved on the person's user (Light, Dark, Match my device).
  useSavedAppearance();
  // The sound switches saved on the person's user.
  useSavedSounds();
  // The Animations switch saved on the person's user.
  useSavedAnimations();
  const guideOverlay = useGuideOverlay();
  // Back returns to a list at the scroll position it was left at.
  useBackScroll();
  const live = useLiveEdit();
  // While editing there is no sidebar at all (the canvas takes its
  // width); the editor's Page menu moves between pages. Ending the edit brings
  // the sidebar back as the person left it.
  const setCollapsed = (value: boolean) => {
    setMotion(true);
    setCollapsedState(value);
    storeCollapsed(value);
  };
  const setMobile = (value: boolean) => {
    if (value !== mobile) setMotion(true);
    setMobileState(value);
  };
  if (motionEditing !== live.editing) {
    setMotionEditing(live.editing);
    setMotion(false);
  }
  // The editor's Page menu opens a record page on the last one viewed.
  useEffect(() => rememberRecord(location.pathname), [location.pathname]);
  const pageName = usePageName();
  // The first-load entrance plays once the shell has rendered.
  useLayoutEffect(() => entranceReady("shell"), []);
  return (
    <EditorProvider><NavigationTrail><div className={`app-shell ${collapsed ? "shell-collapsed" : ""}${live.editing ? " shell-editing" : ""}${motion ? " sidebar-motion" : ""}`} data-sidebar={collapsed ? "collapsed" : "open"}>
      <a className="skip-link" href="#main-content">
        <T id="app-shell.app-shell.skip-to-content">Skip to content</T>
      </a>
      {!live.editing && <Sidebar {...{ collapsed, setCollapsed, mobile, setMobile }} />}
      <div className="app-main">
        {/* runs while the page or anything on it is loading. */}
        <TopLoadingBar />
        {/* While an Admin edits, the editor's top bar takes the header's place. */}
        {live.editing ? (
          <Suspense fallback={<TopHeader setMobile={setMobile} />}><EditorShell pageName={pageName} /></Suspense>
        ) : (
          <TopHeader setMobile={setMobile} />
        )}
        <main id="main-content">
          <FoldAllProvider key={location.pathname}>
          <AppUpdateNotice />
          <TrackingNotice />
          <SectionTabs />
          <div className="fold-all-corner"><FoldAllSlot rank={FOLD_ALL_RANK.page} /></div>
          {dashboardParams.get("fromDashboard") === "1" && <TrailBackLink to={`/${dashboardRole ? `?role=${encodeURIComponent(dashboardRole)}` : ""}`}><T id="app-shell.app-shell.back-to-dashboard">← Back</T></TrailBackLink>}
          {/* Live edit lays the page out at the width staff see and scales it to fit. */}
          <div className="page-zoom">
          <HiddenPageGuard>
            <Suspense fallback={<div data-route-loading="" style={{ display: "contents" }}><LoadingSkeleton /></div>}><Outlet /></Suspense>
          </HiddenPageGuard>
          </div>
          </FoldAllProvider>
        </main>
        {/* what changed, once per new version; not over the editor. */}
        {!live.editing && <UpdateNote />}
        <footer className="app-footer">
          <span>
            <span className="footer-dot" /><T id="app-shell.app-shell.flowbase-workspace">{" {crmName} workspace."}</T>
          </span>
        </footer>
      </div>
      <ToastHost />
      <ShortcutActions />
      {/* Quick actions at the bottom of the page; not over the editor. */}
      <ActionBar />
      {/* Back to top and Jump to bottom on a long page; not over the editor. */}
      {!live.editing && <PageJump />}
      <LiveEditLayer />
      {guideOverlay && <Suspense fallback={null}><GuideOverlay /></Suspense>}
      {mobile && (
        <button
          className="drawer-mobile-close"
          aria-label="Close mobile navigation"
          onClick={() => setMobile(false)}
        >
          <X size={20} />
        </button>
      )}
    </div></NavigationTrail></EditorProvider>
  );
}
