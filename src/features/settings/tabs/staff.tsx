import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import {
  AreaPermissionsCard,
  CardVisibilityCard,
  NavigationVisibilityCard,
  PermissionsEditor,
  RolesCard,
  useCanEditPermissions,
} from "../../../app/roles-permissions";
import { TimeTrackingSettings } from "../../staff/time-tracking";
import { InviteUserCard, StaffAccessCard } from "../users";
import { SubTabs } from "./sub-tabs";

// Company settings › Staff, in three sub-tabs, each its own
// page layout: People (Invite a user, the searchable Staff access table and
// Time tracking; users.manage), Roles & access (Roles, Areas, Dashboard and
// custom cards) and Navigation (which roles see each sidebar heading and tab),
// both Admin. The permission cards share one draft and Save bar across their
// sub-tabs (PermissionsEditor around them).
export function StaffTab() {
  const canManageUsers = usePermissions().can("users.manage");
  const canEditPermissions = useCanEditPermissions();
  return <PermissionsEditor>
    <SubTabs copyKey="settings.staff" tabs={[
      ...(canManageUsers ? [{ tab: "people", name: "People", page: <PageGrid pageKey="settings.staff">
        <Block id="invite" name="Invite a user" h={8}><InviteUserCard /></Block>
        <Block id="staff-access" name="Staff access" h={24}><StaffAccessCard /></Block>
        <Block id="time-tracking" name="Time tracking" h={8}><TimeTrackingSettings /></Block>
      </PageGrid> }] : []),
      ...(canEditPermissions ? [
        { tab: "roles", name: "Roles & Access", page: <PageGrid pageKey="settings.roles">
          <Block id="roles" name="Roles" h={12}><RolesCard /></Block>
          <Block id="areas" name="Area permissions" h={24}><AreaPermissionsCard /></Block>
          <Block id="cards" name="Card visibility" h={16}><CardVisibilityCard /></Block>
        </PageGrid> },
        { tab: "navigation", name: "Navigation", page: <PageGrid pageKey="settings.staff-navigation">
          <Block id="navigation" name="Navigation visibility" h={24}><NavigationVisibilityCard /></Block>
        </PageGrid> },
      ] : []),
    ]} />
  </PermissionsEditor>;
}
