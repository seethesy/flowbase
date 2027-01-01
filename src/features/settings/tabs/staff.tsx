import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { AreaPermissionsCard, PermissionsEditor, RolesCard, useCanEditPermissions } from "../../../app/roles-permissions";
import { TimeTrackingSettings } from "../../staff/time-tracking";
import { InviteUserCard, StaffAccessCard } from "../users";
import { SubTabs } from "./sub-tabs";

// Company settings › Staff, in two sub-tabs, each its own
// page layout: People (Invite a user, the searchable Staff access table and
// Time tracking; users.manage) and Roles & access (Roles and Areas), Admin.
// PermissionsEditor holds the areas' draft and its Save bar.
export function StaffTab() {
  const canManageUsers = usePermissions().can("users.manage");
  const canEditPermissions = useCanEditPermissions();
  return <PermissionsEditor>
    <SubTabs copyKey="settings.staff" tabs={[
      ...(canManageUsers ? [{ tab: "people", name: "People", page: <PageGrid pageKey="settings.staff">
        <Block id="invite" name="Invite a User" h={8}><InviteUserCard /></Block>
        <Block id="staff-access" name="Staff Access" h={24}><StaffAccessCard /></Block>
        <Block id="time-tracking" name="Time Tracking" h={8}><TimeTrackingSettings /></Block>
      </PageGrid> }] : []),
      ...(canEditPermissions ? [
        { tab: "roles", name: "Roles & Access", page: <PageGrid pageKey="settings.roles">
          <Block id="roles" name="Roles" h={12}><RolesCard /></Block>
          <Block id="areas" name="Area Permissions" h={24}><AreaPermissionsCard /></Block>
        </PageGrid> },
      ] : []),
    ]} />
  </PermissionsEditor>;
}
