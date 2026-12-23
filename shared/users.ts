import { z } from "zod";
import { assignableRoleSchema, roleKeySchema } from "./access";

export const userStatuses = [
  "pending",
  "active",
  "deactivated",
  "revoked",
] as const;
export const inviteInputSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  // A stored, active role, built-in or custom.
  role: assignableRoleSchema,
  mobile: z.string().trim().min(1, "Mobile number is required.").max(40),
});
export type InviteInput = z.infer<typeof inviteInputSchema>;
export const userEmailChangeSchema = z.object({ email: z.email().max(254).transform((value) => value.toLowerCase()) });
export const userActionSchema = z.enum([
  "resend",
  "revoke",
  "deactivate",
  "reactivate",
]);
export type UserAction = z.infer<typeof userActionSchema>;
export const userSchema = inviteInputSchema.extend({
  // Any stored role, archived ones too.
  role: roleKeySchema,
  id: z.uuid(),
  name: z.string(),
  secondaryEmail: z.email().nullable(),
  status: z.enum(userStatuses),
  invitedAt: z.iso.datetime(),
  activatedAt: z.iso.datetime().nullable(),
});
export type User = z.infer<typeof userSchema>;
// An invite or Resend invite answers with how the email went out:
// a sign-in link when the person already has a sign-in.
export const userDeliverySchema = userSchema.extend({
  delivery: z.enum(["invite", "sign_in_link"]).optional(),
});
// The time tracking notice: dismissed once per person, on the server.
export const trackingNoticeSchema = z.object({ seen: z.boolean() });
export const authConfigSchema = z.object({
  url: z.url(),
  publishableKey: z.string().min(1),
  // True on the dev site, which shows a "Dev site, test data only" bar.
  devSite: z.boolean().default(false),
  // What the CRM calls itself, for the sign-in page and the tab title. Left out
  // when it can't be read; signing in works without it.
  crmName: z.string().optional(),
});

export function nextUserStatus(
  status: User["status"],
  action: UserAction,
): User["status"] | null {
  if (status === "pending" && action === "resend") return "pending";
  if (status === "pending" && action === "revoke") return "revoked";
  if (status === "active" && action === "deactivate") return "deactivated";
  if (status === "deactivated" && action === "reactivate") return "active";
  return null;
}
