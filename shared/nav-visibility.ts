import { allRoleKeys, isAdminRole, roles, type Role } from "./access";

// Which roles see each sidebar heading and tab. Each role has a list
// of hidden nav keys. A heading's key is its copyId ("sales"), and a tab's key is
// "<heading copyId>.<tab copyId>" ("sales.venues"). Keys come from copyIds, which
// never change (src/app/navigation.ts), so renaming a tab in live edit keeps the
// setting. Hiding only narrows what a role sees: a tab still needs its own rule
// (area permission) to show. It hides navigation: the API answers by area
// permissions, except for a photo gallery that belongs to one page, which closes
// with the page (worker/attachments/visible-files.ts). The API's schemas and
// checks are in shared/nav-visibility-schema.ts.

export const navTabKey = (groupId: string, tabId: string) => `${groupId}.${tabId}`;

// Admin always sees the Company settings heading and its Navigation tab: they
// are where a hidden heading or tab is shown again. Saving a list that hides
// one from Admin is refused (nav-visibility-schema.ts), and an entry has no effect.
const adminKeys: readonly string[] = ["company-settings", navTabKey("company-settings", "navigation")];
export const adminAlwaysSees = (role: string, key: string) => isAdminRole(role) && adminKeys.includes(key);

// Marketing tabs that hold only notes. Migration 0165
// added them to every role's list, so they start hidden; an Admin shows them
// in Company settings › Navigation. Migration 0173 took Movies and Other
// Events off every list: they are the Events tab, which starts visible.
// Saving the first Socials link shows Socials for every role.
export const marketingTabsHiddenByDefault = ["socials", "seo", "website"]
  .map((tab) => navTabKey("marketing", tab));

// One list per stored role key: the built-in roles and any custom role.
export type NavHidden = Record<Role, string[]> & Record<string, string[]>;

const navRoleKeys = () => [...new Set<string>([...roles, ...allRoleKeys()])];
export const emptyNavHidden = (): NavHidden =>
  Object.fromEntries(navRoleKeys().map((role) => [role, []])) as unknown as NavHidden;

// Sorted and without duplicates, so a save compares and audits cleanly. Keeps
// only strings, so the browser can take the API's answer without a schema
// (the schemas are in nav-visibility-schema.ts, off the first load).
export const normalizeNavHidden = (hidden: Partial<Record<string, readonly unknown[]>>): NavHidden =>
  Object.fromEntries(
    [...new Set([...navRoleKeys(), ...Object.keys(hidden)])].map((role) => [
      role,
      !Array.isArray(hidden[role])
        ? []
        : [...new Set(hidden[role]!.filter((key): key is string => typeof key === "string"))].sort(),
    ]),
  ) as unknown as NavHidden;

// The setting the browser uses. It stays empty (everything shown) until it
// loads, and also outside the app, in unit tests.
let current: NavHidden = emptyNavHidden();
export const navHidden = (): NavHidden => current;
// Screens that show the setting (the sidebar, Company settings › Navigation)
// hear when it changes, wherever the change came from.
const hiddenListeners = new Set<() => void>();
export function onNavHiddenChanged(listener: () => void) {
  hiddenListeners.add(listener);
  return () => void hiddenListeners.delete(listener);
}
export function setNavHidden(next: NavHidden) {
  const normal = normalizeNavHidden(next);
  if (JSON.stringify(normal) === JSON.stringify(current)) return;
  current = normal;
  for (const listener of hiddenListeners) listener();
}

// The setting with one heading or tab key renamed (`to`) or taken off every
// role's list (`to` null): a deleted or renamed custom tab.
export function navHiddenWithKey(hidden: NavHidden, from: string, to: string | null): NavHidden {
  return normalizeNavHidden(
    Object.fromEntries(Object.entries(hidden).map(([role, keys]) => [role, keys.flatMap((key) => (key !== from ? [key] : to ? [to] : []))])),
  );
}

// Live edit shows every heading and tab, hidden ones dimmed: set
// while an Admin edits the screen.
let showingAll = false;
export const navShowingAll = () => showingAll;
export function setNavShowingAll(on: boolean) {
  showingAll = on;
}

// Whether a role's setting hides a heading, or a tab under it. An Admin's own
// setting hides it in their normal view only; live edit shows it.
export function navHides(hidden: NavHidden, role: string, groupId: string, tabId?: string) {
  if (isAdminRole(role) && showingAll) return false;
  return navHiddenBy(hidden, role, groupId, tabId);
}
// The setting alone, whatever mode the screen is in.
export function navHiddenBy(hidden: NavHidden, role: string, groupId: string, tabId?: string) {
  const list = (hidden[role] ?? []).filter((key) => !adminAlwaysSees(role, key));
  return list.includes(groupId) || (tabId !== undefined && list.includes(navTabKey(groupId, tabId)));
}
