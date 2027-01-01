import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { TimeTrackingSettings } from "../../staff/time-tracking";
import { InviteUserCard, StaffAccessCard } from "../users";

// Company settings › Staff: who has an account, and the role each has.
export function StaffTab() {
  return <PageGrid pageKey="settings.staff">
    <Block id="invite" name="Invite a User" h={8}><InviteUserCard /></Block>
    <Block id="staff-access" name="Staff Access" h={24}><StaffAccessCard /></Block>
    <Block id="time-tracking" name="Time Tracking" h={8}><TimeTrackingSettings /></Block>
  </PageGrid>;
}
