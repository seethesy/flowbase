import { z } from "zod";
import { isAdminRole, type Actor } from "./access";
import { eventHoursStatusSchema } from "./event-hours";
import { id, localDate } from "./schema-primitives";
import { clockTime, plainHoursRowSchema } from "./work-hours";

// Who approves hours. An event's captain is whoever holds a position marked
// Approves Hours on it: they approve everyone else's hours for that event. A
// Sales Manager approves what no captain can: a captain's own hours, those of an
// event without a captain, and hours for no event. An Admin approves anything,
// their own hours too; nobody else approves their own.

export type ApprovalLine = {
  // null: someone without an id, only a name on a schedule.
  userId: string | null;
  eventId: string | null;
  // The people who can approve the event's hours: with an account that signs in.
  captains: readonly string[];
};
export type Approver = Pick<Actor, "userId" | "role">;

// A custom role based on Sales Manager counts as one (an actor's role is its base).
export const approvesTheRest = (actor: Approver) => isAdminRole(actor.role) || actor.role === "sales_manager";

// What no captain can approve.
const restOnly = (line: ApprovalLine) =>
  line.eventId === null || !line.captains.length || (line.userId !== null && line.captains.includes(line.userId));

export function mayApprove(actor: Approver, line: ApprovalLine): boolean {
  if (isAdminRole(actor.role)) return true;
  if (line.userId === actor.userId) return false;
  if (line.eventId !== null && line.captains.includes(actor.userId)) return true;
  return actor.role === "sales_manager" && restOnly(line);
}

// Whether a line is on someone's list at the top of Hours: what they may approve,
// and for an Admin what no captain can, since a captain's own team is the
// captain's to approve (an Admin corrects anyone's hours in Staff Hours).
export const onApprovalList = (actor: Approver, line: ApprovalLine): boolean =>
  mayApprove(isAdminRole(actor.role) ? { userId: actor.userId, role: "sales_manager" } : actor, line)
  || (isAdminRole(actor.role) && line.userId === actor.userId && restOnly(line));

// What an approver is sent: names, times and positions, and never a rate or an
// amount. `scheduled` is the time the schedule had for the line's position.
const scheduledSchema = z.object({ start: z.string(), end: z.string() }).nullable();
export const approvalRowSchema = plainHoursRowSchema.extend({
  userId: id.nullable(),
  name: z.string(),
  scheduled: scheduledSchema,
});
export type ApprovalRow = z.infer<typeof approvalRowSchema>;
// Someone on the event who hasn't confirmed, or who says they didn't work it.
// canEnter: they have no account, so the approver enters their hours.
export const waitingPersonSchema = z.object({
  cardId: id,
  userId: id.nullable(),
  name: z.string(),
  status: eventHoursStatusSchema,
  canEnter: z.boolean(),
  lines: z.array(z.object({ date: localDate, start: z.string(), end: z.string(), positionId: id.nullable(), position: z.string() })),
});
export type WaitingPerson = z.infer<typeof waitingPersonSchema>;
export const approvalGroupSchema = z.object({
  // null: hours for no event.
  eventId: id.nullable(),
  eventTitle: z.string().nullable(),
  date: localDate.nullable(),
  // The reader is this event's captain.
  captain: z.boolean(),
  // How many people were assigned on it, and how many of them have answered.
  team: z.number().int(),
  confirmed: z.number().int(),
  rows: z.array(approvalRowSchema),
  waiting: z.array(waitingPersonSchema),
});
export type ApprovalGroup = z.infer<typeof approvalGroupSchema>;
export const approvalsSchema = z.object({ groups: z.array(approvalGroupSchema), more: z.boolean() });
export type Approvals = z.infer<typeof approvalsSchema>;

// Hours an approver corrects: the line's day, times and position. Its event stays.
export const lineEditSchema = z.object({ date: localDate, start: clockTime, end: clockTime, positionId: id }).strict();
export type LineEdit = z.infer<typeof lineEditSchema>;
export const approveManySchema = z.object({ ids: z.array(id).min(1).max(200) }).strict();
