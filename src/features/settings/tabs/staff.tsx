import { useState, type ReactNode } from "react";
import { MailPlus, UserPlus } from "lucide-react";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { Button } from "../../../components/shared";
import { refreshPeople } from "../../../services/staff";
import { AddStaffForm } from "../../staff/add-staff-form";
import { InviteStaffDrawer, StaffAccessCard } from "../users";

// Company Settings › Staff: everyone who works here, the role each has and
// whether they can sign in.
export function StaffTab() {
  return <PageGrid pageKey="settings.staff">
    <Block id="staff-access" name="Staff Access" h={24}><StaffAccessCard /></Block>
  </PageGrid>;
}

// The page header's two ways to add a person, with a sign-in or only a staff
// profile, for whoever may manage accounts, and the form that is open. The buttons
// are the header's own children, so live editing arranges each.
export function useAddPeople(): { buttons: ReactNode; form: ReactNode } {
  const { can } = usePermissions();
  const [open, setOpen] = useState<"invite" | "create" | null>(null);
  const close = () => setOpen(null);
  if (!can("users.manage")) return { buttons: null, form: null };
  return {
    buttons: <>
      <Button variant="outline" onClick={() => setOpen("create")}><UserPlus size={16} aria-hidden="true" /><T id="settings.staff.create-staff">Create Staff</T></Button>
      <Button onClick={() => setOpen("invite")}><MailPlus size={16} aria-hidden="true" /><T id="settings.staff.invite-user">Invite User</T></Button>
    </>,
    form: <>
      {open === "invite" && <InviteStaffDrawer onClose={close} onSent={refreshPeople} />}
      {open === "create" && <AddStaffForm onClose={close} onSaved={() => { close(); refreshPeople(); }} />}
    </>,
  };
}
