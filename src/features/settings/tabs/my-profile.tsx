import { useAuth } from "../../../app/auth";
import { T } from "../../../app/copy";
import { Button } from "../../../components/shared";
import { NotificationSettings } from "../../home/notification-settings";
import { StaffProfile } from "../../staff/staff-profile";

// Settings › Profile: the signed-in person's own profile, with the cards
// of their staff page (layout staff.detail), and how the app reaches them
// (layout notifications.settings). Anyone else's profile is /staff/<id>.
export function MyProfile() {
  const auth = useAuth();
  const user = auth?.user;
  return <>
    {user && <StaffProfile id={user.id} heading={false} />}
    {user && <NotificationSettings />}
    <Button onClick={() => void auth?.signOut()}><T id="settings.my-profile.sign-out">Sign Out</T></Button>
  </>;
}
