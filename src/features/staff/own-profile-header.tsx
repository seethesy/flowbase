import type { User } from "../../../shared/users";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { staffApi } from "../../services/staff";
import { ProfileHeader, ProfileRole, ProfileStatusPill, profileStatusOf } from "./profile-header";

// The header of Settings › Profile: the signed-in person as their profile has
// them, which is read again after a change there; until it loads, as they
// signed in.
export function OwnProfileHeader({ user }: { user: User }) {
  const member = useResource(["staff", user.id], () => staffApi.get(user.id)).data;
  return (
    <ProfileHeader pageKey="notifications.settings" id={user.id} name={member?.name ?? user.name} own manage={false}
      titleAside={<>
        <ProfileRole role={member ? member.role : user.role} />
        <ProfileStatusPill status={member ? profileStatusOf(member) : "active"} />
      </>}
      subtitle={<T id="settings.my-profile.subtitle">{"Your profile and how {crmName} reaches you"}</T>} />
  );
}
