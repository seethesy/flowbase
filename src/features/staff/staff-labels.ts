import { activeRoleKeys, isAdminRole, mayGiveRole } from "../../../shared/access";
import { formatPhone } from "../../../shared/phone";
import type { StaffMember } from "../../../shared/staff";

// How the staff directory and a person's profile write a staff member's values.
// "Hidden" is a value the viewer may not see (null from the API).
export const mobileLabel = (mobile: string | null) =>
  mobile === null ? "Hidden" : mobile ? formatPhone(mobile) : "—";
export const hiddenLabel = (value: string | null) => (value === null ? "Hidden" : value || "—");
// Drives / Has a car: Yes, No or not set.
export const yesNoLabel = (value: boolean | null) => (value === null ? "—" : value ? "Yes" : "No");
export const yesNoValue = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");
export const yesNoParse = (value: string) => (value === "yes" ? true : value === "no" ? false : null);
export const yesNoOptions = [
  { value: "", label: "Not set" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];
// Which roles someone may give: Admin only where `adminToo`, and Software
// Engineer only if they are one.
export const assignableRoles = (giver: string | undefined, adminToo: boolean) =>
  activeRoleKeys().filter((role) => mayGiveRole(giver, role) && (adminToo || !isAdminRole(role)));
export const statusLabel = (member: Pick<StaffMember, "active" | "status">) =>
  member.active ? "Active" : member.status === "pending" ? "Invited" : "Inactive";
// The profile's positions, or, with none set, the ones the person is
// scheduled for on the staffing sheet.
export const shownPositions = (member: Pick<StaffMember, "positions" | "scheduledPositions">) =>
  member.positions.length ? member.positions : (member.scheduledPositions ?? []);
