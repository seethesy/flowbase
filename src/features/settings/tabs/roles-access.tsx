import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { ArchivedRolesCard, AreaPermissionsCard, PermissionsEditor, RolesCard } from "../../../app/roles-permissions";
import type { CodeColumns } from "../../../../shared/page-grid";

// The roles beside the archived ones, then every area across the page.
const columns: CodeColumns = { columns: [["roles"], ["archived-roles"]], weights: [2, 1], below: ["areas"] };

// Developer › Roles & Access: what each role is called and may do. Giving a
// person a role is on Company settings › Staff.
export function RolesAccessTab() {
  return <PermissionsEditor>
    <PageGrid pageKey="settings.roles" columns={columns}>
      <Block id="roles" name="Roles" h={12}><RolesCard /></Block>
      <Block id="archived-roles" name="Archived Roles" h={6}><ArchivedRolesCard /></Block>
      <Block id="areas" name="Area Permissions" h={24}><AreaPermissionsCard /></Block>
    </PageGrid>
  </PermissionsEditor>;
}
