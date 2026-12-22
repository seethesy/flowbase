import { roles, type Role } from "../../../shared/access";
import { navHidden, navHiddenBy } from "../../../shared/nav-visibility";
import {
  emptyNavLayout,
  mergeNav,
  navDocOf,
  type MergedGroup,
  type NavLayoutDoc,
} from "../../../shared/navigation-layout";
import { navLayoutSchema } from "../../../shared/navigation-layout-schema";
import { z } from "zod";
import { request } from "../../services/core";
import { roleLabel } from "../../services/users";
import { useLiveEdit } from "../copy";
import { navigationGroups, savedNavigationLayout, setNavLayout, type NavGroup, type NavTab } from "../navigation";
import { usePermissions } from "../permissions";

// The sidebar's arrangement in live edit: headings and tabs are
// added, renamed, removed and reordered in Company settings › Navigation,
// staged as one navigation document and saved by the live-edit Save; Cancel drops them. Edit chrome: its wording isn't wrapped in <T>.

// The arrangement as the editor sees it: the staged one, or the saved one.
export function useArrangement() {
  const live = useLiveEdit();
  const { actor } = usePermissions();
  const groups = mergeNav(navigationGroups, live.navLayoutPending ?? savedNavigationLayout());
  const stage = (next: MergedGroup[]) => {
    const doc = navDocOf(next);
    const saved = savedNavigationLayout() ?? emptyNavLayout();
    live.stageNavLayout(JSON.stringify(navDocOf(mergeNav(navigationGroups, saved))) === JSON.stringify(doc) ? null : doc);
  };
  const removal = () => ({ at: new Date().toISOString(), by: actor?.userId ?? "Admin" });
  return { live, groups, stage, removal, canEdit: live.editing && live.canEditLayout && !live.previewRole };
}

// Who a heading or tab is hidden from, Admin included, with the
// live-edit "Who sees this" changes staged.
export function hiddenFromRoles(hiddenSetting: ReturnType<typeof navHidden>, groupId: string, tabId?: string): Role[] {
  return roles.filter((role) => navHiddenBy(hiddenSetting, role, groupId, tabId));
}

// The "Hidden" badge in live edit: dimmed with who it's hidden from.
export function HiddenBadge({ group, tab }: { group: NavGroup; tab?: NavTab }) {
  const live = useLiveEdit();
  if (!live.editing || live.previewRole) return null;
  const hidden = hiddenFromRoles(live.navPending ?? navHidden(), group.copyId, tab?.copyId);
  if (!hidden.length) return null;
  const who = hidden.map(roleLabel).join(", ");
  return (
    <span className="nav-hidden-badge" title={`Hidden from: ${who}`} aria-label={`Hidden from ${who}`}>
      Hidden
    </span>
  );
}

// Saves the arrangement with the live-edit Save.
export async function saveNavLayout(doc: NavLayoutDoc) {
  const { layout } = await request(z.object({ layout: navLayoutSchema.nullable() }), "/api/permissions/navigation-layout", "PUT", doc);
  setNavLayout(layout);
}
