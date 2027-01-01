/* eslint max-lines-per-function: ["error", 700] -- the tree's rows, drags and pickers all edit one draft arrangement. */
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Plus, Search, Trash2, Users, X } from "lucide-react";
import { z } from "zod";
import { activeRoleKeys, isAdminRole } from "../../shared/access";
import { adminAlwaysSees, navHidden, navHiddenWithKey, normalizeNavHidden, setNavHidden, type NavHidden } from "../../shared/nav-visibility";
import { navHiddenSchema } from "../../shared/nav-visibility-schema";
import type { NavIconName } from "../../shared/nav-icon-names";
import {
  builtinNavKeys,
  emptyNavLayout,
  homeKey,
  mergeNav,
  moved,
  navDocOf,
  navSlug,
  tabKeyClash,
  untabbedPages,
  type MergedGroup,
  type MergedTab,
  type NavLayoutDoc,
  type NavTabDelete,
  type NavTabRename,
} from "../../shared/navigation-layout";
import { navLayoutProblem, navLayoutSchema } from "../../shared/navigation-layout-schema";
import { confirmDialog } from "../components/shared/dialog";
import { FoldGroup } from "../components/shared/fold-group";
import { usePhone } from "../components/shared/use-phone";
import { Button } from "../components/ui/button";
import { Dropdown } from "../components/ui/Dropdown";
import { request } from "../services/core";
import { roleLabel } from "../services/users";
import { COPY_QUERY_KEY, copyApi, useLiveEdit } from "./copy";
import { saveNavLayout } from "./live-edit/nav-editor";
import { headingBlocked, keyOf, saveNavHidden, tabBlocked, withCell } from "./live-edit/nav-visibility-editor";
import { NavVisibleTo } from "./nav-visible-to";
import { defaultGroupIcon, navIconList, navIcons } from "./nav-icons";
import { developerGroup, navigationGroups, navKey, savedNavigationLayout, secondaryPages, setNavLayout, useNavigationVersion, type NavGroup, type NavTab } from "./navigation";
import { usePermissions } from "./permissions";
import { showSaved } from "./saved-value";

// Company settings › Navigation, where an Admin arranges the sidebar (it
// replaces the editor's Menu panel, now the sidebar is hidden while
// editing). A tree of headings and their tabs: drag (or the arrow
// buttons and "Heading") to reorder tabs and move them under another heading,
// drag headings into order; rename (blank = the default name), hide or show,
// choose who sees each, and each page without a tab, and its
// icon (nav-icons.ts). A preview of the sidebar sits beside it. Save writes
// the same documents the Menu panel did: the arrangement, the
// built-in names' wording and who sees what. Settings, the Dashboard, Company
// settings and its Navigation tab can't be hidden from Admin. Admin configuration chrome: its wording isn't wrapped
// in <T> (like roles-permissions.tsx).
// Hidden means one thing, the role lists live edit's "Who sees
// this" eye sets: Hide hides it from every role, Show shows it to every role,
// and each row says who sees it. Rows refresh when either setting changes
// elsewhere while nothing is unsaved; Save never writes over a change made
// elsewhere since the page loaded, and runs the server's checks first.
// The Admin's own tabs can be deleted, and renaming one renames its
// address, page and keys (sent with Save, POST .../navigation-layout/tabs).

const NAV_MIME = "application/x-flowbase-nav";
type Dragged = { group: string; tab?: string };
// The heading and its tabs that must stay in sight of Admin.
const REQUIRED_GROUP = "dashboard";

type Draft = {
  groups: MergedGroup[];
  // Built-in names by wording key (nav.<copyId>); "" goes back to the default.
  names: Record<string, string>;
  hidden: NavHidden;
  // The Admin's own tabs deleted or renamed since the last save, by
  // their saved ids.
  deletes: NavTabDelete[];
  renames: NavTabRename[];
};
const savedDraft = (): Draft => ({
  groups: mergeNav(navigationGroups, savedNavigationLayout()),
  names: {},
  hidden: normalizeNavHidden(navHidden()),
  deletes: [],
  renames: [],
});
// What was saved, to tell whether it changed elsewhere: the
// arrangement as the editor reads it and each role's non-empty list.
const stampOf = (layout: NavLayoutDoc | null, hidden: NavHidden) =>
  JSON.stringify([
    navDocOf(mergeNav(navigationGroups, layout)),
    Object.entries(normalizeNavHidden(hidden))
      .filter(([, keys]) => keys.length)
      .sort(([a], [b]) => a.localeCompare(b)),
  ]);
const savedStamp = () => stampOf(savedNavigationLayout(), navHidden());
// The saved settings now, read again from the server (and kept as the ones in force).
// No strict schema, as src/app/auth.tsx reads the same answer.
const permissionsBody = z.object({ navHidden: z.record(z.string(), z.array(z.string())).optional(), navLayout: z.unknown() });
async function latestStamp() {
  const body = await request(permissionsBody, "/api/permissions");
  const layout = body.navLayout as NavLayoutDoc | null | undefined;
  if (layout !== undefined) setNavLayout(layout && Array.isArray(layout.groups) ? layout : null);
  if (body.navHidden) setNavHidden(body.navHidden as NavHidden);
  return savedStamp();
}
const tabChangesResult = z.object({ layout: navLayoutSchema.nullable(), hidden: navHiddenSchema });
// A tab of the Admin's own removed in the older form (Hide used to
// set `removed`) is listed under Hidden tabs, with Show and Delete.
const listed = (tab: MergedTab) => !(tab.custom && tab.removed);
const tabKey = (tab: MergedTab) => `${tab.custom ? "c" : "b"}:${tab.from ?? ""}:${tab.id}`;
const codeGroup = (id: string) => navigationGroups.find((group) => group.copyId === id);
// A built-in tab's code entry, wherever it sits now.
const codeTab = (groupId: string, tab: MergedTab) => (tab.custom ? undefined : codeGroup(tab.from ?? groupId)?.tabs.find((each) => each.copyId === tab.id));

// The roles that see a heading or tab with these lists (the ones
// live edit's eye sets). Roles that can't open it whatever the lists say don't
// count; `adminAlways` keeps Admin (the Dashboard). `some` says whether the
// lists hide it from any role that could open it.
export function seenByRoles(nav: NavGroup, navTab: NavTab | undefined, hidden: NavHidden, adminAlways = false) {
  const key = keyOf(nav, navTab);
  const roles: string[] = [];
  let some = false;
  for (const role of activeRoleKeys()) {
    if (isAdminRole(role) && adminAlways) {
      roles.push(role);
      continue;
    }
    if (navTab ? tabBlocked(nav, navTab, role) : headingBlocked(nav, role)) continue;
    const list = hidden[role] ?? [];
    if ((navTab && list.includes(nav.copyId)) || list.includes(key)) some = true;
    else roles.push(role);
  }
  return { key, roles, some };
}

const seenText = (off: boolean, roles: string[]) => (off ? "Hidden for everyone" : `Visible to ${roles.map(roleLabel).join(", ")}`);

export function NavigationSettings() {
  useNavigationVersion();
  const live = useLiveEdit();
  const { can } = usePermissions();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>(savedDraft);
  const [base, setBase] = useState<Draft>(savedDraft);
  const [loaded, setLoaded] = useState(savedStamp);
  const [stale, setStale] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [picker, setPicker] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  // The saved arrangement can load (or change elsewhere) after this opens.
  const latest = JSON.stringify(savedDraft());
  useEffect(() => {
    if (dirty) return;
    const fresh = JSON.parse(latest) as Draft;
    setDraft(fresh);
    setBase(fresh);
    setLoaded(savedStamp());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only when what is saved changes.
  }, [latest]);
  if (!live.canEditLayout) return <p className="muted">Only an Admin who can edit pages arranges the navigation.</p>;
  const groups = draft.groups;
  const canChooseRoles = can("users.manage");
  const unlisted = groups.flatMap((group) => group.tabs.filter((tab) => !listed(tab)).map((tab) => ({ group, tab })));

  // ---- names --------------------------------------------------------------------
  const savedName = (copyId: string, fallback: string) => live.overrides[navKey(copyId)] ?? fallback;
  const groupName = (group: MergedGroup) => {
    if (group.custom) return group.name ?? group.id;
    const key = navKey(group.id);
    const fallback = codeGroup(group.id)?.name ?? group.id;
    return key in draft.names ? draft.names[key] || fallback : savedName(group.id, fallback);
  };
  const tabName = (group: MergedGroup, tab: MergedTab) => {
    if (tab.custom) return tab.name ?? tab.id;
    const key = navKey(tab.id);
    const fallback = codeTab(group.id, tab)?.name ?? tab.id;
    return key in draft.names ? draft.names[key] || fallback : savedName(tab.id, fallback);
  };
  const update = (change: (current: Draft) => Draft) => {
    setDraft(change);
    setError("");
  };
  const setGroups = (next: MergedGroup[]) => update((current) => ({ ...current, groups: next }));
  const setGroup = (id: string, change: (group: MergedGroup) => MergedGroup) => setGroups(groups.map((group) => (group.id === id ? change(group) : group)));
  const setTab = (groupId: string, key: string, change: (tab: MergedTab) => MergedTab) =>
    setGroup(groupId, (group) => ({ ...group, tabs: group.tabs.map((tab) => (tabKey(tab) === key ? change(tab) : tab)) }));
  // Whether a tab of the Admin's own is saved under this id.
  const savedCustomTab = (groupId: string, id: string) =>
    base.groups.some((group) => group.id === groupId && group.tabs.some((tab) => tab.custom && tab.id === id));
  // The saved id of a custom tab now called `id` in the draft, or null when it is new.
  const savedIdOf = (renames: NavTabRename[], groupId: string, id: string) =>
    renames.find((each) => each.group === groupId && each.to === id)?.from ?? (savedCustomTab(groupId, id) ? id : null);
  const rename = (group: MergedGroup, tab: MergedTab | undefined, name: string) => {
    const custom = tab ? tab.custom : group.custom;
    if (custom) {
      // A new heading's or tab's name is plain text and can't be blank.
      const text = name.trim();
      if (!text) return;
      if (!tab) {
        setGroup(group.id, (each) => ({ ...each, name: text }));
        return;
      }
      // A tab of the Admin's own takes the new name's id too: its
      // address, page and "Who sees this" key move with it on Save.
      const id = navSlug(text, []);
      update((current) => {
        const from = savedIdOf(current.renames, group.id, tab.id);
        const renames = current.renames.filter((each) => !(each.group === group.id && each.to === tab.id));
        return {
          ...current,
          groups: current.groups.map((each) =>
            each.id !== group.id ? each : { ...each, tabs: each.tabs.map((one) => (tabKey(one) === tabKey(tab) ? { ...one, id, name: text } : one)) },
          ),
          hidden: id === tab.id ? current.hidden : navHiddenWithKey(current.hidden, `${group.id}.${tab.id}`, `${group.id}.${id}`),
          renames: from && from !== id ? [...renames, { group: group.id, from, to: id, name: text }] : renames,
        };
      });
      return;
    }
    const key = navKey(tab ? tab.id : group.id);
    update((current) => ({ ...current, names: { ...current.names, [key]: name } }));
  };

  // ---- moving ---------------------------------------------------------------------
  const shownGroups = groups;
  const moveGroup = (id: string, by: number) => {
    const index = groups.findIndex((group) => group.id === id);
    setGroups(moved(groups, index, by));
  };
  // A tab moves under `toGroup`, before the tab with key `before` (else last).
  const moveTab = (fromGroup: string, key: string, toGroup: string, before?: string) => {
    const source = groups.find((group) => group.id === fromGroup)!;
    const tab = source.tabs.find((each) => tabKey(each) === key)!;
    const label = `${groupName(source)} › ${tabName(source, tab)}`;
    if (fromGroup !== toGroup) {
      if (tab.custom) {
        setMessage(`${label} is a page of its own heading: it can't move under another one.`);
        return;
      }
    }
    const home = tab.from ?? fromGroup;
    const placed: MergedTab = { ...tab, from: home === toGroup ? undefined : home };
    if (!placed.from) delete placed.from;
    const next = groups.map((group) => {
      let tabs = group.tabs;
      if (group.id === fromGroup) tabs = tabs.filter((each) => tabKey(each) !== key);
      if (group.id === toGroup) {
        const at = before ? tabs.findIndex((each) => tabKey(each) === before) : -1;
        tabs = at < 0 ? [...tabs, placed] : [...tabs.slice(0, at), placed, ...tabs.slice(at)];
      }
      return tabs === group.tabs ? group : { ...group, tabs };
    });
    setGroups(next);
    if (fromGroup !== toGroup) setMessage(`${label} is now under ${groupName(groups.find((group) => group.id === toGroup)!)}.`);
  };
  // One place up or down among the tabs the tree lists (not the hidden ones).
  const stepTab = (groupId: string, key: string, by: number) =>
    setGroup(groupId, (each) => {
      const shown = each.tabs.filter(listed);
      const target = shown[shown.findIndex((tab) => tabKey(tab) === key) + by];
      if (!target) return each;
      const tab = each.tabs.find((one) => tabKey(one) === key)!;
      const rest = each.tabs.filter((one) => one !== tab);
      const at = rest.indexOf(target) + (by > 0 ? 1 : 0);
      return { ...each, tabs: [...rest.slice(0, at), tab, ...rest.slice(at)] };
    });
  const drop = (from: Dragged, to: Dragged) => {
    if (!from.tab) {
      if (to.tab || from.group === to.group) return;
      const index = groups.findIndex((group) => group.id === from.group);
      const target = groups.findIndex((group) => group.id === to.group);
      const next = [...groups];
      const [item] = next.splice(index, 1);
      next.splice(target > index ? target - 1 : target, 0, item);
      setGroups(next);
      return;
    }
    moveTab(from.group, from.tab, to.group, to.tab);
  };
  const dragProps = (item: Dragged) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.stopPropagation();
      event.dataTransfer.setData(NAV_MIME, JSON.stringify(item));
      event.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(NAV_MIME)) return;
      event.preventDefault();
      event.stopPropagation();
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      try {
        drop(JSON.parse(event.dataTransfer.getData(NAV_MIME)) as Dragged, item);
      } catch {
        // Not a navigation item.
      }
    },
  });

  // ---- hiding, icons, who sees ------------------------------------------------------
  const required = (group: MergedGroup) => group.id === REQUIRED_GROUP;
  const navGroupOf = (group: MergedGroup): NavGroup => ({
    copyId: group.id,
    name: groupName(group),
    tabs: group.tabs.map((tab) => codeTab(group.id, tab) ? { ...codeTab(group.id, tab)!, ...(tab.from ? { home: tab.from } : {}) } : { copyId: tab.id, name: tabName(group, tab), to: "" }),
    ...(group.custom ? { custom: true } : {}),
  });
  // Whether Admin always sees it: the Dashboard with its tabs, the Company
  // settings heading and its Navigation tab, wherever that tab sits.
  const adminSees = (group: MergedGroup, tab?: MergedTab) =>
    required(group) || adminAlwaysSees("admin", tab ? homeKey(group.id, tab) : group.id);
  // A tab's entry in its heading; a page without a tab has only its code entry.
  const navTabOf = (nav: NavGroup, group: MergedGroup, tab: MergedTab | undefined): NavTab | undefined =>
    tab && (nav.tabs[group.tabs.indexOf(tab)] ?? codeTab(group.id, tab));
  const seenBy = (group: MergedGroup, tab: MergedTab | undefined, hidden: NavHidden) => {
    const nav = navGroupOf(group);
    return seenByRoles(nav, navTabOf(nav, group, tab), hidden, adminSees(group, tab));
  };
  const hiddenForEveryone = (group: MergedGroup, tab?: MergedTab) =>
    Boolean(tab ? tab.removed : group.removed) || seenBy(group, tab, draft.hidden).roles.length === 0;
  // Hide: off every role's list it can be on; Show: on every list again, and
  // a tab removed in the older form comes back.
  const setShown = (group: MergedGroup, tab: MergedTab | undefined, shown: boolean) => {
    const { key } = seenBy(group, tab, draft.hidden);
    update((current) => {
      let hidden = current.hidden;
      for (const role of activeRoleKeys()) if (!(isAdminRole(role) && adminSees(group, tab))) hidden = withCell(hidden, role, key, shown);
      const groups = !shown
        ? current.groups
        : current.groups.map((each) =>
            each.id !== group.id
              ? each
              : tab
                ? { ...each, tabs: each.tabs.map((one) => (tabKey(one) === tabKey(tab) ? { ...one, removed: null } : one)) }
                : { ...each, removed: null },
          );
      return { ...current, hidden, groups };
    });
  };
  // A tab of the Admin's own goes, with its page, layout and who
  // sees it, when Save is pressed.
  const deleteTab = async (group: MergedGroup, tab: MergedTab) => {
    const name = tabName(group, tab);
    const ok = await confirmDialog({
      title: `Delete the tab ${name}?`,
      body: "Its page and its layout are deleted. This can't be undone.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    update((current) => {
      const from = savedIdOf(current.renames, group.id, tab.id);
      return {
        ...current,
        groups: current.groups.map((each) => (each.id !== group.id ? each : { ...each, tabs: each.tabs.filter((one) => tabKey(one) !== tabKey(tab)) })),
        hidden: navHiddenWithKey(current.hidden, `${group.id}.${tab.id}`, null),
        renames: current.renames.filter((each) => !(each.group === group.id && each.to === tab.id)),
        deletes: from ? [...current.deletes, { group: group.id, tab: from }] : current.deletes,
      };
    });
    setMessage(`${groupName(group)} › ${name} is deleted when you save.`);
  };
  // A heading's pages without a tab, by the names on screen. Adding one gives
  // it a tab, last under its heading; removing the tab leaves the page open
  // from search and links.
  const pageTab = (id: string): MergedTab => ({ id, custom: false, removed: null });
  const pagesOf = (group: MergedGroup) => untabbedPages(navigationGroups, groups, group.id).map((id) => ({ id, name: tabName(group, pageTab(id)) }));
  const addPage = (group: MergedGroup, id: string) => {
    setGroup(group.id, (each) => ({ ...each, tabs: [...each.tabs, pageTab(id)] }));
    setMessage(`${tabName(group, pageTab(id))} is now a tab under ${groupName(group)}.`);
  };
  const removePageTab = (group: MergedGroup, tab: MergedTab) => {
    setGroup(group.id, (each) => ({ ...each, tabs: each.tabs.filter((one) => tabKey(one) !== tabKey(tab)) }));
    setMessage(`${tabName(group, tab)} has no tab now. Its page still opens from search and from links.`);
  };
  // A name a new or renamed tab can't take, because a tab already
  // holds its key (built-in tabs wherever they sit) or its name under that heading.
  const tabNameProblem = (group: MergedGroup, name: string, self?: MergedTab) => {
    const text = name.trim();
    if (!text) return null;
    const page = pagesOf(group).find((each) => each.id === navSlug(text, []) || each.name.trim().toLowerCase() === text.toLowerCase());
    if (page) return `${page.name} is a page of ${groupName(group)} without a tab: choose it in Add a page`;
    const clash =
      tabKeyClash(groups, group.id, navSlug(text, []), self?.custom ? self.id : undefined) ??
      (() => {
        const same = group.tabs.find((tab) => tab !== self && tabName(group, tab).trim().toLowerCase() === text.toLowerCase());
        return same ? { group, tab: same } : null;
      })();
    return clash && clash.tab !== self ? `A tab called ${tabName(clash.group, clash.tab)} already exists under ${groupName(clash.group)}` : null;
  };
  const setIcon = (group: MergedGroup, tab: MergedTab | undefined, icon: NavIconName | undefined) => {
    const apply = <E extends MergedTab>(each: E): E => {
      const next = { ...each, icon };
      if (!icon) delete next.icon;
      return next;
    };
    if (tab) setTab(group.id, tabKey(tab), apply);
    else setGroup(group.id, apply);
    setPicker(null);
  };

  // ---- saving -------------------------------------------------------------------------
  const reload = () => {
    const fresh = savedDraft();
    setDraft(fresh);
    setBase(fresh);
    setLoaded(savedStamp());
    setStale(false);
    setError("");
    setMessage("");
  };
  const save = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const doc = navDocOf(draft.groups);
      // The server's own check first, so its refusal is never the first sign.
      const problem = navLayoutProblem(doc, builtinNavKeys(navigationGroups));
      if (problem) {
        setError(problem);
        return;
      }
      // Never over a change saved elsewhere since this page loaded.
      if ((await latestStamp()) !== loaded) {
        setStale(true);
        return;
      }
      let savedHidden = base.hidden;
      // Deleted and renamed tabs of the Admin's own first: their
      // pages and keys go or move, and the arrangement below names them as they are now.
      if (draft.deletes.length || draft.renames.length) {
        const result = await request(tabChangesResult, "/api/permissions/navigation-layout/tabs", "POST", { deletes: draft.deletes, renames: draft.renames });
        setNavLayout(result.layout);
        setNavHidden(result.hidden);
        savedHidden = normalizeNavHidden(result.hidden);
      }
      const savedDoc = navDocOf(mergeNav(navigationGroups, savedNavigationLayout() ?? emptyNavLayout()));
      // The arrangement next, so new headings and tabs exist before who sees them.
      if (JSON.stringify(doc) !== JSON.stringify(savedDoc)) await saveNavLayout(doc);
      const names = Object.entries(draft.names);
      const edits = names.flatMap(([key, text]) => (text.trim() ? [{ key, text: text.trim(), placeholders: [] }] : []));
      if (edits.length) showSaved(COPY_QUERY_KEY, await copyApi.save(edits), { client, loadsAgain: true });
      for (const [key, text] of names) if (!text.trim() && live.overrides[key] !== undefined) await copyApi.reset(key);
      if (names.length) await client.invalidateQueries({ queryKey: COPY_QUERY_KEY });
      if (JSON.stringify(draft.hidden) !== JSON.stringify(savedHidden)) await saveNavHidden(draft.hidden);
      const fresh = { ...savedDraft(), names: {} };
      setDraft(fresh);
      setBase(fresh);
      setLoaded(savedStamp());
      setMessage("Navigation saved.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // ---- one heading, tab or page -----------------------------------------------------------
  const visibleTo = (group: MergedGroup, tab: MergedTab | undefined, label: string) => {
    const nav = navGroupOf(group);
    return <NavVisibleTo label={label} group={nav} tab={navTabOf(nav, group, tab)} adminSees={adminSees(group, tab)} hidden={draft.hidden}
      onChange={(change) => update((current) => ({ ...current, hidden: change(current.hidden) }))} />;
  };
  // A page of a heading that has no tab: who sees its name in search and the
  // breadcrumb.
  const pageRow = (group: MergedGroup, page: { id: string; name: string }) => {
    const tab = pageTab(page.id);
    const label = `${groupName(group)} › ${page.name}`;
    const id = `${group.id}|page:${page.id}`;
    const seen = seenBy(group, tab, draft.hidden);
    const off = hiddenForEveryone(group, tab);
    return (
      <li key={page.id} className={`nav-settings-row${off ? " is-hidden" : ""}`}>
        <span className="nav-settings-page-name">{page.name}</span>
        <small className="muted">No tab</small>
        <Button variant="ghost" aria-label={`Visible to: ${label}`} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
          <Users size={14} aria-hidden="true" /> Visible to
        </Button>
        <Button variant="ghost" aria-label={`${off ? "Show" : "Hide"} ${label}`} title={off ? "Show it to every role" : "Hide it from every role"} onClick={() => setShown(group, tab, off)}>
          {off ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />} {off ? "Show" : "Hide"}
        </Button>
        {(off || seen.some) && <small className="nav-settings-seen muted">{seenText(off, seen.roles)}</small>}
        {open === id && visibleTo(group, tab, label)}
      </li>
    );
  };
  const row = (group: MergedGroup, tab: MergedTab | undefined, index: number, count: number) => {
    const name = tab ? tabName(group, tab) : groupName(group);
    const label = tab ? `${groupName(group)} › ${name}` : name;
    const id = tab ? `${group.id}|${tabKey(tab)}` : group.id;
    const seen = seenBy(group, tab, draft.hidden);
    const removed = hiddenForEveryone(group, tab);
    const locked = required(group) ? !tab || index === 0 : adminSees(group, tab);
    const icon = (tab ? tab.icon : group.icon) as NavIconName | undefined;
    const Icon = icon ? navIcons[icon].icon : tab ? null : navIcons[defaultGroupIcon(group.id)].icon;
    const lastVisibleTab = Boolean(tab && group.custom && !group.tabs.some((each) => each !== tab && !hiddenForEveryone(group, each)));
    // A heading of the Admin's own keeps at least one tab.
    const lastTab = Boolean(tab && group.custom && !group.removed && !group.tabs.some((each) => each !== tab && !each.removed));
    const builtinTab = Boolean(tab && !tab.custom);
    return (
      <div className={`nav-settings-row${removed ? " is-hidden" : ""}`}>
        <GripVertical size={14} aria-hidden="true" className="nav-settings-grip" />
        <button
          type="button"
          className="nav-settings-icon"
          aria-label={`Icon for ${label}`}
          title="Choose an Icon"
          aria-expanded={picker === id}
          onClick={() => setPicker(picker === id ? null : id)}
        >
          {Icon ? <Icon size={16} aria-hidden="true" /> : <span className="muted" aria-hidden="true">—</span>}
        </button>
        <NameInput
          label={`Name of ${label}`}
          value={name}
          placeholder={tab ? (codeTab(group.id, tab)?.name ?? "") : (codeGroup(group.id)?.name ?? "")}
          hint={
            !tab
              ? undefined
              : tab.custom
                ? "Renaming this tab changes its address too."
                : `Renaming a built-in tab changes its label only: its address stays ${codeTab(group.id, tab)?.to ?? ""}.`
          }
          check={tab?.custom ? (next) => tabNameProblem(group, next, tab) : undefined}
          onChange={(next) => rename(group, tab, next)}
        />
        {tab && (
          <Dropdown
            aria-label={`Heading for ${label}`}
            value={group.id}
            disabled={tab.custom}
            title={tab.custom ? "A new tab stays under its own heading." : undefined}
            onChange={(event) => moveTab(group.id, tabKey(tab), event.target.value)}
          >
            {groups.map((each) => (
              <option key={each.id} value={each.id}>
                {groupName(each)}
              </option>
            ))}
          </Dropdown>
        )}
        <button type="button" className="nav-settings-step" aria-label={`Move ${label} Up`} disabled={index === 0} onClick={() => (tab ? stepTab(group.id, tabKey(tab), -1) : moveGroup(group.id, -1))}>
          <ArrowUp size={13} aria-hidden="true" />
        </button>
        <button type="button" className="nav-settings-step" aria-label={`Move ${label} Down`} disabled={index === count - 1} onClick={() => (tab ? stepTab(group.id, tabKey(tab), 1) : moveGroup(group.id, 1))}>
          <ArrowDown size={13} aria-hidden="true" />
        </button>
        {canChooseRoles && (
          <Button variant="ghost" aria-label={`Visible to: ${label}`} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
            <Users size={14} aria-hidden="true" /> Visible to
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={`${removed ? "Show" : "Hide"} ${label}`}
          disabled={!canChooseRoles || (locked && !removed) || (lastVisibleTab && !removed)}
          title={
            !canChooseRoles
              ? "Only an Admin who manages users chooses who sees it."
              : locked
                ? "Always shown to Admin."
                : lastVisibleTab && !removed
                  ? "A heading keeps at least one tab."
                  : removed
                    ? "Show it to every role"
                    : builtinTab
                      ? "Hide it from every role. Built-in tabs can be hidden, not deleted."
                      : "Hide it from every role"
          }
          onClick={() => setShown(group, tab, removed)}
        >
          {removed ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />} {removed ? "Show" : "Hide"}
        </Button>
        {tab?.custom && (
          <Button
            variant="destructive-ghost"
            aria-label={`Delete ${label}`}
            disabled={lastTab}
            title={lastTab ? "A heading keeps at least one tab." : "Delete this tab and its page"}
            onClick={() => void deleteTab(group, tab)}
          >
            <Trash2 size={14} aria-hidden="true" /> Delete
          </Button>
        )}
        {tab && codeTab(group.id, tab)?.untabbed && !tab.removed && (
          <Button variant="ghost" aria-label={`Remove the Tab ${label}`} title="Take the tab away. The page still opens from search and from links." onClick={() => removePageTab(group, tab)}>
            <X size={14} aria-hidden="true" /> Remove Tab
          </Button>
        )}
        {(removed || seen.some) && (
          <small className="nav-settings-seen muted">{seenText(removed, seen.roles)}</small>
        )}
        {picker === id && (
          <IconPicker
            label={label}
            current={icon}
            onPick={(next) => setIcon(group, tab, next)}
            onClose={() => setPicker(null)}
          />
        )}
        {open === id && canChooseRoles && visibleTo(group, tab, label)}
      </div>
    );
  };

  return (
    <div className="nav-settings">
      <div className="nav-settings-main">
        <p className="muted">
          Drag headings and tabs into order, or use the arrows. Choose a tab's heading to move it under another one. A blank name goes back to the default.
          Settings, the Dashboard and Company Settings are always shown to Admin. Built-in tabs can be hidden, not deleted. A page without a tab opens from search and from links; Add a Page gives it a tab.
        </p>
        <ol className="nav-settings-tree" aria-label="Sidebar Headings">
          {shownGroups.map((group, index) => {
            const name = groupName(group);
            const tabs = group.tabs.filter(listed).length;
            return (
              <li key={group.id} className="nav-settings-heading" aria-label={name} {...dragProps({ group: group.id })}>
                <PhoneFold name={name} fold={`heading.${group.id}`} count={`${tabs} ${tabs === 1 ? "page" : "pages"}`}>
                {row(group, undefined, index, shownGroups.length)}
                <ol className="nav-settings-tabs" aria-label={`Tabs Under ${name}`}>
                  {group.tabs.filter(listed).map((tab, tabIndex, shown) => (
                    <li key={tabKey(tab)} {...dragProps({ group: group.id, tab: tabKey(tab) })}>
                      {row(group, tab, tabIndex, shown.length)}
                    </li>
                  ))}
                </ol>
                {canChooseRoles && pagesOf(group).length > 0 && (
                  <ul className="nav-settings-tabs" aria-label={`Pages of ${name} Without a Tab`}>{pagesOf(group).map((page) => pageRow(group, page))}</ul>
                )}
                {adding === group.id ? (
                  <NewName
                    label={`New Tab Under ${name}`}
                    check={(text) => tabNameProblem(group, text)}
                    onAdd={(tabName) => {
                      setAdding(null);
                      const id = navSlug(tabName, []);
                      setGroup(group.id, (each) => ({ ...each, tabs: [...each.tabs, { id, name: tabName, custom: true, removed: null }] }));
                      setMessage(`${tabName} is added under ${name}: a blank page.`);
                    }}
                    onCancel={() => setAdding(null)}
                  />
                ) : (
                  <div className="nav-settings-adds">
                    <button type="button" className="nav-settings-add" aria-label={`Add Tab Under ${name}`} onClick={() => setAdding(group.id)}>
                      <Plus size={13} aria-hidden="true" /> Tab
                    </button>
                    {pagesOf(group).length > 0 && (
                      <Dropdown
                        aria-label={`Add a Page of ${name} As a Tab`}
                        value=""
                        placeholder="Add a Page"
                        options={pagesOf(group).map((page) => ({ value: page.id, label: page.name }))}
                        onValueChange={(id) => addPage(group, id)}
                      />
                    )}
                  </div>
                )}
                </PhoneFold>
              </li>
            );
          })}
          {secondaryPages.map((page) => (
            <li key={page.to} className="nav-settings-heading nav-settings-fixed" aria-label={page.name}>
              <div className="nav-settings-row">
                <span className="nav-settings-fixed-name">{savedName(page.copyId, page.name)}</span>
                <small className="muted">At the bottom of the sidebar, for everyone</small>
              </div>
            </li>
          ))}
        </ol>
        {unlisted.length > 0 && (
          <section className="nav-settings-unlisted" aria-label="Hidden Tabs">
            <strong>Hidden Tabs</strong>
            <p className="muted">Tabs of your own hidden before. Show one to put it back under its heading, or delete it.</p>
            <ul>
              {unlisted.map(({ group, tab }) => {
                const label = `${groupName(group)} › ${tabName(group, tab)}`;
                return (
                  <li key={`${group.id}|${tabKey(tab)}`} className="nav-settings-row">
                    <span className="nav-settings-fixed-name">{label}</span>
                    <Button variant="ghost" aria-label={`Show ${label}`} onClick={() => setShown(group, tab, true)}>
                      <Eye size={14} aria-hidden="true" /> Show
                    </Button>
                    <Button variant="destructive-ghost" aria-label={`Delete ${label}`} onClick={() => void deleteTab(group, tab)}>
                      <Trash2 size={14} aria-hidden="true" /> Delete
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {adding === "" ? (
          <NewName
            label="New Heading"
            onAdd={(name) => {
              setAdding(null);
              const id = navSlug(name, [...groups.map((group) => group.id), ...[...navigationGroups, developerGroup].map((group) => group.copyId)]);
              setGroups([...groups, { id, name, custom: true, removed: null, tabs: [{ id: "overview", name: "Overview", custom: true, removed: null }] }]);
              setMessage(`${name} is added with one blank tab.`);
            }}
            onCancel={() => setAdding(null)}
          />
        ) : (
          <Button variant="outline" onClick={() => setAdding("")}>
            <Plus size={14} aria-hidden="true" /> Add Heading
          </Button>
        )}
        <p className="nav-settings-message" role="status" aria-live="polite">
          {message}
        </p>
        {stale && (
          <div role="alert" className="nav-settings-stale">
            <p>
              The navigation was changed elsewhere after this page loaded, so your changes weren't saved. Reload to see the current navigation, then make
              your changes again.
            </p>
            <Button variant="outline" onClick={reload}>
              Reload
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="error-message">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button variant="outline" disabled={!dirty || saving} onClick={() => { setDraft(base); setMessage(""); setError(""); setStale(false); }}>
            Discard Changes
          </Button>
          <Button shortcut="save" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save Navigation"}
          </Button>
        </div>
      </div>
      <PhoneFold name="Preview" fold="preview">
        <SidebarPreview groups={groups} groupName={groupName} tabName={tabName} hidden={hiddenForEveryone} />
      </PhoneFold>
    </div>
  );
}

// On a phone a heading, with its own row and its tabs, folds to its name and
// number of pages, and the preview to its name. What is typed stays while folded.
function PhoneFold({ name, fold, count, children }: { name: string; fold: string; count?: string; children: ReactNode }) {
  const userId = usePermissions().actor?.userId ?? null;
  return usePhone()
    ? <FoldGroup title={name} count={count} keep remember={{ userId, pageKey: "settings.navigation", cardKey: fold }}>{children}</FoldGroup>
    : <>{children}</>;
}

// The sidebar as it will read, headings with their tabs; ones hidden for
// everyone left out.
function SidebarPreview({
  groups,
  groupName,
  tabName,
  hidden,
}: {
  groups: MergedGroup[];
  groupName: (group: MergedGroup) => string;
  tabName: (group: MergedGroup, tab: MergedTab) => string;
  hidden: (group: MergedGroup, tab?: MergedTab) => boolean;
}) {
  return (
    <aside className="nav-settings-preview" aria-label="Sidebar Preview">
      <strong className="nav-settings-preview-title">Preview</strong>
      <ul>
        {groups.filter((group) => !hidden(group) && group.tabs.some((tab) => !hidden(group, tab))).map((group) => {
          const Icon = navIcons[group.icon ?? defaultGroupIcon(group.id)].icon;
          return (
            <li key={group.id}>
              <span className="nav-settings-preview-heading">
                <Icon size={16} aria-hidden="true" /> {groupName(group)}
              </span>
              <ul>
                {group.tabs.filter((tab) => !hidden(group, tab)).map((tab) => {
                  const TabIcon = tab.icon ? navIcons[tab.icon].icon : null;
                  return (
                    <li key={tabKey(tab)} data-icon={tab.icon}>
                      {TabIcon && <TabIcon size={13} aria-hidden="true" />} {tabName(group, tab)}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

// Choose from the library (with a search box), or Default.
function IconPicker({ label, current, onPick, onClose }: { label: string; current?: NavIconName; onPick: (icon: NavIconName | undefined) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node) && !(event.target as Element).closest?.(".nav-settings-icon")) onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onClose]);
  const term = query.trim().toLowerCase();
  const icons = useMemo(() => navIconList.filter((icon) => !term || icon.label.toLowerCase().includes(term) || icon.name.includes(term)), [term]);
  return (
    <div
      className="nav-settings-picker"
      role="dialog"
      aria-label={`Icon for ${label}`}
      ref={wrap}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
    >
      <label className="editor-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Search Icons" placeholder="Search icons" value={query} autoFocus onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="nav-settings-icons">
        <button type="button" className="nav-settings-default" aria-pressed={!current} onClick={() => onPick(undefined)}>
          Default
        </button>
        {icons.map(({ name, icon: Icon, label: iconLabel }) => (
          <button key={name} type="button" className="nav-settings-icon-choice" aria-label={iconLabel} title={iconLabel} aria-pressed={current === name} data-icon={name} onClick={() => onPick(name)}>
            <Icon size={18} aria-hidden="true" />
          </button>
        ))}
        {icons.length === 0 && <p className="muted">No icon matches.</p>}
      </div>
    </div>
  );
}

// A name field that keeps the change until Enter or leaving it. `check` says
// why a name can't be taken: it shows under the field at once
// and the name isn't taken.
function NameInput({
  label,
  value,
  placeholder,
  hint,
  check,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  hint?: string;
  check?: (value: string) => string | null;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const problem = text !== value ? (check?.(text) ?? null) : null;
  const commit = () => {
    if (text !== value && !problem) onChange(text);
  };
  return (
    <>
      <input
        className="nav-settings-name"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        title={hint}
        value={text}
        placeholder={placeholder}
        maxLength={60}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
      />
      {problem && (
        <p role="alert" className="error-message nav-settings-problem">
          {problem}
        </p>
      )}
    </>
  );
}

function NewName({ label, check, onAdd, onCancel }: { label: string; check?: (name: string) => string | null; onAdd: (name: string) => void; onCancel: () => void }): ReactNode {
  const [name, setName] = useState("");
  const problem = check?.(name) ?? null;
  return (
    <form
      className="nav-settings-new"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !problem) onAdd(name.trim());
      }}
    >
      <input
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        value={name}
        maxLength={60}
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onCancel();
        }}
      />
      <Button type="submit" variant="outline" disabled={!name.trim() || Boolean(problem)}>
        Add
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {problem && (
        <p role="alert" className="error-message nav-settings-problem">
          {problem}
        </p>
      )}
    </form>
  );
}
