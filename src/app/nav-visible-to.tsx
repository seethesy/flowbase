import { activeRoleKeys, isAdminRole } from "../../shared/access";
import type { NavHidden } from "../../shared/nav-visibility";
import { RoundCheck } from "../components/ui/round-check";
import { roleLabel } from "../services/users";
import { headingBlocked, keyOf, tabBlocked, withCell } from "./live-edit/nav-visibility-editor";
import type { NavGroup, NavTab } from "./navigation";

// The roles a heading, a tab or a page without a tab is shown to, a check per
// role. A role that can't reach it anyway is disabled with the reason.
// `adminSees`: Admin and Software Engineer always see it.
export function NavVisibleTo({ label, group, tab, adminSees, hidden, onChange }: {
  label: string;
  group: NavGroup;
  tab: NavTab | undefined;
  adminSees: boolean;
  hidden: NavHidden;
  onChange: (change: (hidden: NavHidden) => NavHidden) => void;
}) {
  const key = keyOf(group, tab);
  return (
    <fieldset className="nav-settings-who" aria-label={`Visible to ${label}`}>
      <legend>Visible to</legend>
      <p className="muted">Hides it from the sidebar, tabs, breadcrumb and the editor's Page Menu. The role's permissions still apply.</p>
      <ul>
        {activeRoleKeys().map((role) => {
          const list = hidden[role] ?? [];
          const headingOff = Boolean(tab) && list.includes(group.copyId);
          const adminLocked = isAdminRole(role) && adminSees;
          const blocked = adminLocked
            ? `Always shown to ${roleLabel(role)}`
            : headingOff
              ? `${group.name} is hidden`
              : tab
                ? tabBlocked(group, tab, role)
                : headingBlocked(group, role);
          const shown = adminLocked || (!headingOff && !list.includes(key));
          return (
            <li key={role}>
              <label title={blocked ?? undefined}>
                <RoundCheck
                  checked={shown && (!blocked || adminLocked)}
                  disabled={Boolean(blocked)}
                  onChange={(event) => {
                    const { checked } = event.target;
                    onChange((current) => withCell(current, role, key, checked));
                  }}
                />
                {roleLabel(role)}
                {isAdminRole(role) && !adminLocked ? <small> normal view only</small> : blocked ? <small> {blocked}</small> : null}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
