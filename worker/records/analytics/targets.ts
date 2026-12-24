import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { describeTargets, noTargets, storedTargetsSchema, type StoredTargets, type Targets, type TargetsInput } from "../../../shared/analytics-targets";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { settings } from "../../db/schema";
import { ApiError } from "../../hono";

// The yearly targets of Analytics › Overview: one setting holding every year's.
const KEY = "targets";
const parse = (value: unknown): StoredTargets => {
  const parsed = storedTargetsSchema.safeParse(value);
  return parsed.success ? parsed.data : { years: {} };
};

export async function readTargets(db: DbLike): Promise<Targets> {
  const [row] = await db.select({ value: settings.value, updatedAt: settings.updatedAt }).from(settings).where(eq(settings.key, KEY));
  return { ...parse(row?.value), updatedAt: row?.updatedAt.toISOString() ?? null };
}

// Saves one year's targets, audited as a setting under that year's names. A save
// from an outdated copy, the first one among them, changes nothing.
export async function saveTargets(db: Db, actor: Actor, year: number, { updatedAt, ...targets }: TargetsInput): Promise<Targets> {
  return db.transaction(async (tx) => {
    // The row is there to lock even for the first save, so two at once can't both be it.
    await tx.insert(settings).values({ key: KEY, value: { years: {} }, createdBy: actor.userId, updatedBy: actor.userId }).onConflictDoNothing({ target: settings.key });
    const [current] = await tx.select().from(settings).where(eq(settings.key, KEY)).for("update");
    const before = parse(current.value);
    const first = !Object.keys(before.years).length;
    if (!(first && updatedAt === null) && current.updatedAt.getTime() !== Date.parse(updatedAt ?? ""))
      throw new ApiError(409, STALE_CODE, "The targets changed since you opened them. Load the current ones and make your changes again.");
    const years = { ...before.years, [year]: targets };
    await tx.update(settings).set({ value: { years }, updatedBy: actor.userId }).where(eq(settings.id, current.id));
    await writeAudit(tx, actor, {
      entityType: "setting",
      entityId: current.id,
      action: "update",
      before: describeTargets(year, before.years[year] ?? noTargets),
      after: describeTargets(year, targets),
    });
    return readTargets(tx);
  });
}
