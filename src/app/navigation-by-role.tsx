import { Fragment, type ReactNode } from "react";
import { activeRoleKeys } from "../../shared/access";
import { FoldGroup } from "../components/shared/fold-group";
import { roleLabel } from "../services/users";
import { Plural } from "./copy";
import { groupPlaces, isOneTab, type NavGroup, type NavTab } from "./navigation";
import { usePermissions } from "./permissions";
import "./navigation-by-role.css";

// The Navigation By Role matrix on a phone: a fold for each role, with its name
// and how many pages it sees, holding the same checks (`cell`) as the role's
// column.
export function NavigationByRole({ groups, cell, sees }: {
  groups: NavGroup[];
  cell: (group: NavGroup, tab: NavTab | undefined, role: string) => ReactNode;
  sees: (group: NavGroup, tab: NavTab | undefined, role: string) => boolean;
}) {
  const userId = usePermissions().actor?.userId ?? null;
  return <div className="nav-roles">{activeRoleKeys().map((role) => {
    const pages = groups.reduce((count, group) => count + groupPlaces(group).filter((tab) => sees(group, tab, role)).length, 0);
    return <FoldGroup key={role} title={roleLabel(role)} count={<Plural id="navigation-by-role.pages" count={pages} one="{count} page" other="{count} pages" />}
      remember={{ userId, pageKey: "settings.staff-navigation", cardKey: `role.${role}` }}>
      <ul className="nav-roles__list">{groups.map((group) => <Fragment key={group.copyId}>
        <li className="nav-roles__heading"><span>{group.name}</span>{cell(group, undefined, role)}</li>
        {!isOneTab(group) && groupPlaces(group).map((tab) => <li key={tab.copyId} className="nav-roles__tab"><span>{tab.name}</span>{cell(group, tab, role)}</li>)}
      </Fragment>)}</ul>
    </FoldGroup>;
  })}</div>;
}
