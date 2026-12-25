import { z } from "zod";
import {
  clearResultSchema,
  deletedCountSchema,
  deletedRecordSchema,
  deleteResultSchema,
  purgeResultSchema,
  type DeletableEntity,
} from "../../shared/deletions";
import { id } from "../../shared/schema-primitives";
import { request, requestLimited } from "./core";

// Bulk delete and restore: one batched request of at most 100 ids.
export const deletionsApi = {
  remove: (entityType: DeletableEntity, ids: string[]) =>
    request(deleteResultSchema, `/api/deletions/${entityType}`, "POST", { ids }),
  // swap: a BEO whose event has another one takes its place.
  restore: (entityType: DeletableEntity, ids: string[], swap = false) =>
    request(z.object({ restored: z.array(id) }), `/api/deletions/${entityType}/restore`, "POST", { ids, ...(swap ? { swap } : {}) }),
  // Company settings › History (Admin).
  list: () => requestLimited(deletedRecordSchema, "/api/deletions"),
  // How many records Clear History would delete.
  count: () => request(deletedCountSchema, "/api/deletions/count"),
  // Delete permanently (Admin), one record or all of them.
  purge: (entityType: DeletableEntity, ids: string[]) =>
    request(purgeResultSchema, `/api/deletions/${entityType}/purge`, "POST", { ids }),
  clear: () => request(clearResultSchema, "/api/deletions/clear", "POST", {}),
};
