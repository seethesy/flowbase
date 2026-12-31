import { and, eq, isNull } from "drizzle-orm";
import { actorFor, isAdminRole, roleKeyOf, type Actor } from "../../shared/access";
import type { NotificationType } from "../../shared/notifications";
import { can, leadScope, mayViewAllProduction } from "../../shared/policy";
import { canBeSalesperson } from "../../shared/role-permissions";
import { canSeePayments } from "../../shared/visibility";
import type { DbLike } from "../db/client";
import { users } from "../db/schema";
import { withPolicyScope } from "../policy-scope";
import { bindPolicy, loadMatrix } from "../records/settings/permissions";

// Who may be told about each notification type: whose settings list it, whose
// choices for it are kept, and who is emailed or texted about it. Each rule asks
// the permission that opens what the notification is about, so a custom role
// follows its own levels.
type Audience = (actor: Actor) => boolean;

const everyone: Audience = () => true;
const runsTheBusiness: Audience = (actor) => isAdminRole(actor.role) || actor.role === "sales_manager";
// Notices about a salesperson's own records reach only roles that can be one.
const sells = (actor: Actor) => canBeSalesperson(roleKeyOf(actor));
const sellsAndSeesPayments: Audience = (actor) =>
  sells(actor) && canSeePayments(actor, { assignedSalespersonId: actor.userId });
const sellsAndReadsProposals: Audience = (actor) => sells(actor) && can(actor, "proposals.read");
const maintainsTheApp: Audience = (actor) => can(actor, "developer.read");

export const notificationAudience: Record<NotificationType, Audience> = {
  account_email_changed: everyone,
  task_assigned: everyone,
  task_due_soon: everyone,
  task_due: everyone,
  task_completed: everyone,
  staff_assigned: everyone,
  staff_unassigned: everyone,
  lead_assigned: (actor) => sells(actor) && can(actor, "leads.read"),
  // A new inquiry has no salesperson yet, so only who sees every lead opens it.
  inquiry_received: (actor) => runsTheBusiness(actor) && leadScope(actor) === "all",
  proposal_answered: sellsAndReadsProposals,
  addendum_reminder: sellsAndReadsProposals,
  payment_due: sellsAndSeesPayments,
  payment_overdue: sellsAndSeesPayments,
  payment_received: sellsAndSeesPayments,
  hours_confirm: everyone,
  hours_due: everyone,
  // An event's captain can be anyone who is staffed on it.
  hours_waiting: everyone,
  hours_changed: everyone,
  payroll_approved: everyone,
  approval_requested: runsTheBusiness,
  approval_decided: everyone,
  inventory_conflict: (actor) => can(actor, "inventory.write"),
  production_alert: (actor) => mayViewAllProduction(actor) || actor.role === "kitchen_lead",
  pickup_ready: everyone,
  announcement: everyone,
  collector_failure: maintainsTheApp,
  system_health: maintainsTheApp,
};
export const mayBeTold = (actor: Actor, type: NotificationType) => notificationAudience[type](actor);

// An event's own salesperson and Production Leads hear about its problems in the
// app whatever their role is. Email and text still follow the audience.
export const toldInAppAnyway: ReadonlySet<NotificationType> = new Set(["inventory_conflict", "production_alert"]);

// Runs `run` with the stored roles and permissions in force, and gives it a
// check of a person's stored role against a type's audience.
export const withAudience = <T>(
  db: DbLike,
  run: (told: (person: { id: string; role: string }, type: NotificationType) => boolean) => Promise<T>,
): Promise<T> =>
  withPolicyScope(async () => {
    await bindPolicy(() => loadMatrix(db));
    return run((person, type) => mayBeTold(actorFor(person.id, person.role), type));
  });

// Everyone who may be told about a type, for one that goes to its whole
// audience: active people with an account.
export async function audienceOf(db: DbLike, type: NotificationType): Promise<string[]> {
  const people = await db.select({ id: users.id, role: users.role }).from(users)
    .where(and(eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt)));
  return withAudience(db, async (told) => people.filter((person) => told(person, type)).map((person) => person.id));
}
