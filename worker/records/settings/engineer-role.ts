import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { isSoftwareEngineer, mayGiveRole, type Actor } from "../../../shared/access";
import type { DbLike } from "../../db/client";
import { users } from "../../db/schema";
import { ApiError } from "../../hono";

// The Software Engineer role is a Software Engineer's to give, change and take
// away: an Admin can't grant it, remove it, or deactivate or delete the account
// of someone who has it. Every change to a user's role or access asks here,
// inside its own transaction.

type Account = Pick<typeof users.$inferSelect, "id" | "role" | "status" | "hasAccount" | "archivedAt">;

const refused = (message: string) => new ApiError(403, "FORBIDDEN", message);

// Before a role is given: in an invite, a role change, or when a removed role's
// people move to another one.
export function assertMayGiveRole(actor: Actor, role: string) {
  if (!mayGiveRole(actor.role, role)) throw refused("Only a Software Engineer can give the Software Engineer role.");
}

// Before someone's account is changed in a way that gives or takes access:
// reactivated, restored, or its sign-in address changed before first use.
export function assertMayChangeAccount(actor: Actor, account: Pick<Account, "role">) {
  if (!mayGiveRole(actor.role, account.role))
    throw refused("Only a Software Engineer can change a Software Engineer's account.");
}

// Before someone loses their role or their access: another role, deactivated,
// a revoked invite, deleted. The last active Software Engineer keeps both,
// whoever asks.
export async function assertMayTakeRole(tx: DbLike, actor: Actor, account: Account) {
  if (!isSoftwareEngineer(account.role)) return;
  assertMayChangeAccount(actor, account);
  if (account.status !== "active" || !account.hasAccount || account.archivedAt) return;
  // One such change at a time, so two Software Engineers can't remove each other
  // at once.
  await tx.execute(sql`select pg_advisory_xact_lock(360038)`);
  const [other] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, account.role), eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt), ne(users.id, account.id)))
    .limit(1);
  if (!other)
    throw new ApiError(409, "LAST_SOFTWARE_ENGINEER", "This is the last active Software Engineer. Give someone else the role first.");
}
