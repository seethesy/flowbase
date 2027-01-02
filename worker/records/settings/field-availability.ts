import { isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  fieldRecordTypes,
  normalizeFieldAvailability,
  recordTypeFields,
  type FieldAvailability,
} from "../../../shared/field-availability";
import { fieldRegistry } from "../../../shared/fields";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { fieldAvailability } from "../../db/schema";
import { ApiError } from "../../hono";

// Company settings › Setup › Events › Fields: one row per record type with the field keys the
// Admin made unavailable. Only the browser applies it; the API keeps returning
// every field's data.

// Every audit row for a save belongs to this one entity.
export const FIELD_AVAILABILITY_AUDIT_ID = "00000000-0000-4000-8000-000000000387";

export async function loadFieldAvailability(db: DbLike): Promise<FieldAvailability> {
  const rows = await db
    .select({ recordType: fieldAvailability.recordType, unavailable: fieldAvailability.unavailable })
    .from(fieldAvailability)
    .where(isNull(fieldAvailability.archivedAt));
  return normalizeFieldAvailability(Object.fromEntries(rows.map((row) => [row.recordType, row.unavailable])));
}

// Why a setting can't be saved, or null: every key must be a field of its record
// type, and a required field can't be made unavailable.
export function fieldAvailabilityProblem(value: FieldAvailability): string | null {
  for (const type of fieldRecordTypes) {
    const fields = recordTypeFields(type, fieldRegistry);
    for (const key of value[type]) {
      const field = fields.find((each) => each.key === key);
      if (!field) return `There is no field "${key}".`;
      if (field.required) return `${field.label} is required and can't be made unavailable.`;
    }
  }
  return null;
}

// Saves every record type's list, audit-logged with the lists before and after.
export async function saveFieldAvailability(db: Db, actor: Actor, next: FieldAvailability): Promise<FieldAvailability> {
  const saved = normalizeFieldAvailability(next);
  const problem = fieldAvailabilityProblem(saved);
  if (problem) throw new ApiError(400, "INVALID_FIELDS", problem);
  return db.transaction(async (tx) => {
    const before = await loadFieldAvailability(tx);
    const changed = fieldRecordTypes.filter((type) => JSON.stringify(before[type]) !== JSON.stringify(saved[type]));
    if (!changed.length) return before;
    for (const type of changed)
      await tx
        .insert(fieldAvailability)
        .values({ recordType: type, unavailable: saved[type], createdBy: actor.userId, updatedBy: actor.userId })
        .onConflictDoUpdate({
          target: fieldAvailability.recordType,
          set: { unavailable: saved[type], archivedAt: null, updatedBy: actor.userId, updatedAt: sql`now()` },
        });
    await writeAudit(tx, actor, {
      entityType: "field_availability",
      entityId: FIELD_AVAILABILITY_AUDIT_ID,
      action: "update",
      before: Object.fromEntries(changed.map((type) => [type, before[type]])),
      after: Object.fromEntries(changed.map((type) => [type, saved[type]])),
    });
    return saved;
  });
}
