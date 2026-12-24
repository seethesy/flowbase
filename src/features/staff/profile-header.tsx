import type { StaffMember } from "../../../shared/staff";
import { T } from "../../app/copy";
import { initials } from "../../components/record-display";
import { RoleText } from "../../components/shared";
import "./profile-header.css";

// The top of a person's profile (their page, and their own on Settings ›
// Profile): their picture before the name, their role and whether they are
// active beside it.

export function ProfilePicture({ name }: { name: string }) {
  return <span className="avatar profile-picture" aria-hidden="true">{initials(name)}</span>;
}

// Staff without an account have no role.
export function ProfileRole({ role }: { role: string | null }) {
  return role
    ? <span className="status-pill status-pill--info" data-staff-role={role}><RoleText role={role} /></span>
    : <span className="status-pill status-pill--neutral" data-staff-role=""><T id="staff.staff-profile.no-account">{"No {crmName} account"}</T></span>;
}

// How a person's status reads: Invited until they sign in, then Active or Inactive.
export type ProfileStatus = "pending" | "active" | "deactivated";
export const profileStatusOf = (person: Pick<StaffMember, "status" | "active">): ProfileStatus =>
  person.status === "pending" ? "pending" : person.active ? "active" : "deactivated";
export const profileStatusTone = { pending: "warning", active: "success", deactivated: "neutral" } as const;
export const profileStatusText = {
  pending: <T id="staff.status.invited">Invited</T>,
  active: <T id="staff.status.active">Active</T>,
  deactivated: <T id="staff.status.inactive">Inactive</T>,
};
export function ProfileStatusPill({ status }: { status: ProfileStatus }) {
  return <span className={`status-pill status-pill--${profileStatusTone[status]}`} data-staff-status={status}>{profileStatusText[status]}</span>;
}
