import type { User } from "../../../shared/users";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { PageHeader } from "../../components/shared";
import { staffApi } from "../../services/staff";
import { ProfilePicture, ProfileRole, ProfileStatusPill, profileStatusOf } from "./profile-header";

// The header of Settings › Profile: the signed-in person as their profile has
// them, which is read again after a change there; until it loads, as they
// signed in.
export function OwnProfileHeader({ user }: { user: User }) {
  const member = useResource(["staff", user.id], () => staffApi.get(user.id)).data;
  const name = member?.name ?? user.name;
  return (
    <PageHeader pageKey="notifications.settings" title={name} lead={<ProfilePicture name={name} />}
      titleAside={<>
        <ProfileRole role={member ? member.role : user.role} />
        <ProfileStatusPill status={member ? profileStatusOf(member) : "active"} />
      </>}
      subtitle={<T id="settings.my-profile.subtitle">{"Your profile and how {crmName} reaches you"}</T>} />
  );
}
