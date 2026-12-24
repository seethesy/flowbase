import { z } from "zod";
import { staffSkillSchema } from "./skills";
import { assignableRoleSchema, roleKeySchema } from "./access";
import { id, text } from "./schema-primitives";
import { userStatuses } from "./users";

// Staff directory and profiles: one list of staff with the positions they
// can work, used by tasks, staffing and the truck log. A staff
// member is a user (shared/users.ts); revoked invitations aren't listed.
//
// Staff without accounts: an Admin adds them with a name, phone and
// positions. They have no email, no invite and no sign-in, their Role is blank,
// they can be scheduled on event shifts, and they never receive notifications.
export const staffMemberSchema = z.object({
  id,
  name: z.string(),
  // Empty for staff without an account.
  email: z.string(),
  secondaryEmail: z.email().nullable(),
  // Visible to FT+ and to the person themselves (staff_contact); null otherwise.
  mobile: z.string().nullable(),
  // Blank (null) for staff without an account.
  role: roleKeySchema.nullable(),
  // False for staff added without a Flowbase account: no sign-in, no notifications.
  hasAccount: z.boolean(),
  status: z.enum(userStatuses),
  // Active staff can sign in and be staffed; pending and deactivated staff can't.
  active: z.boolean(),
  positions: z.array(z.string()),
  // The positions the person is scheduled for on the staffing sheet,
  // sorted; only on the directory list, which shows them when the profile has
  // no positions of its own.
  scheduledPositions: z.array(z.string()).optional(),
  // What the Company notes about the person say, as plain text; "" with none.
  // Only for whoever reads them (staff_notes); null otherwise. They are changed
  // on the profile's Notes card.
  notes: z.string().nullable(),
  // Profile details, on every staff profile. Address and the internal
  // staff ID follow the mobile number's rule (staff_contact), so they're null
  // for everyone else. The staff ID is worked out from the phone number
  // (staffIds below), never typed in; "" when there's no phone number. Drives and
  // Has a car are Yes (true), No (false) or not set (null), readable by anyone
  // who can see the directory.
  address: z.string().nullable(),
  employeeId: z.string().nullable(),
  drives: z.boolean().nullable(),
  hasCar: z.boolean().nullable(),
  // The SMS opt-in and when it was given. STOP replies are honored by the SMS
  // channel.
  smsConsent: z.boolean(),
  smsConsentAt: z.iso.datetime().nullable(),
  // The live title and bio on proposals ("" when not set), readable
  // by everyone who can see the directory.
  proposalTitle: z.string().default(""),
  proposalBio: z.string().default(""),
  // The person's pending change waiting for Admin: only for them and for
  // people who manage users; null when there is none.
  proposalRequest: z.object({
    id,
    sentAt: z.iso.datetime(),
    proposalTitle: z.string(),
    proposalBio: z.string(),
  }).nullable().optional(),
  // Staff pay: present only for people who may read pay (Admin and
  // Technical by default, the Staff pay area). Everyone else's
  // response has no pay keys at all.
  payType: z.enum(["hourly", "per_event", "salary"]).nullable().optional(),
  payRate: z.string().optional(),
  // The person's skills, in the list's order (category, then skill);
  // everyone who can see the directory reads them.
  skills: z.array(staffSkillSchema).default([]),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

const mobile = text(40).min(1, "Mobile number is required.");
// Both optional, always; the bio keeps its line breaks.
export const MAX_PROPOSAL_TITLE = 100;
export const MAX_PROPOSAL_BIO = 600;
export const proposalTitleSchema = z.string().trim().max(MAX_PROPOSAL_TITLE, `Keep the title to ${MAX_PROPOSAL_TITLE} characters.`);
export const proposalBioSchema = z.string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().max(MAX_PROPOSAL_BIO, `Keep the bio to ${MAX_PROPOSAL_BIO} characters.`));
// POST /api/staff/<id>/proposal-request: the person's own title and bio, for approval.
export const proposalRequestInputSchema = z.object({
  proposalTitle: proposalTitleSchema.default(""),
  proposalBio: proposalBioSchema.default(""),
}).strict();
export type ProposalRequestInput = z.input<typeof proposalRequestInputSchema>;
export const staffUpdateSchema = z
  .object({
    name: text(200).min(1, "Name is required.").optional(),
    mobile: mobile.optional(),
    secondaryEmail: z.union([z.email(), z.literal("")]).nullable().optional(),
    role: assignableRoleSchema.optional(),
    positions: z
      .array(text(100).min(1))
      .max(30)
      .refine(
        (values) => new Set(values).size === values.length,
        "List each position once.",
      )
      .optional(),
    // Admin only.
    address: text(1000).optional(),
    drives: z.boolean().nullable().optional(),
    hasCar: z.boolean().nullable().optional(),
    smsConsent: z.boolean().optional(),
    // Admin only; anyone else submits their own for approval.
    proposalTitle: proposalTitleSchema.optional(),
    proposalBio: proposalBioSchema.optional(),
    // Active or Inactive for staff without an account; people
    // with an account change status in Company settings › Users.
    status: z.enum(["active", "deactivated"]).optional(),
  })
  .strict();
export type StaffUpdate = z.infer<typeof staffUpdateSchema>;

// An Admin adds a staff member who has no Flowbase account.
export const staffCreateSchema = z
  .object({
    name: text(200).min(1, "Name is required."),
    mobile: text(40).default(""),
    positions: z
      .array(text(100).min(1))
      .max(30)
      .refine((values) => new Set(values).size === values.length, "List each position once.")
      .default([]),
  })
  .strict();
export type StaffCreate = z.input<typeof staffCreateSchema>;
// What anyone may change on their own profile; everything else is Admin's.
export const selfEditableStaffFields = ["mobile", "secondaryEmail", "smsConsent"] as const;


// The internal staff ID: the last 4 digits of the phone number;
// when another listed staff member's number ends the same way, the 5th-last
// digit is added, then the 6th, and so on until it's unique. It's worked out from
// the current numbers, so adding someone whose number ends the same way
// lengthens both IDs. Two people with the very same number keep the whole number.
export function staffIds(members: readonly { id: string; mobile: string | null }[]): Map<string, string> {
  const digits = members.map((member) => ({ id: member.id, digits: (member.mobile ?? "").replace(/\D/g, "") }));
  return new Map(
    digits.map(({ id, digits: own }) => {
      if (!own) return [id, ""];
      const others = digits.filter((other) => other.id !== id && other.digits);
      let length = Math.min(4, own.length);
      while (length < own.length && others.some((other) => other.digits.endsWith(own.slice(-length)))) length++;
      return [id, own.slice(-length)];
    }),
  );
}
