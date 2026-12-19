import {
  beoSceneSchema,
  beoViewSchema,
  type BeoView,
  type BeoAreaInput,
  type BeoAreaUpdate,
  type BeoNotesInput,
  type CleanupInput,
  type LayoutCopyInput,
  type RunOfShowInput,
} from "../../shared/beo";
import { beoListRowSchema, type BeoListQuery } from "../../shared/beo-list";
import { beoImportResultSchema, type BeoImportInput } from "../../shared/beo-import";
import { cachedBeo, isNetworkError } from "../offline/db";
import { structuredBeoSaveTicketSchema, structuredBeoSchema } from "../../shared/structured-beo";
import type { StructuredDocument } from "../../shared/structured-document";
import { proposalEditLockSchema } from "../../shared/proposals";
import { z } from "zod";
import { structuredDocumentSchema } from "../../shared/structured-document";
import { at, query, request } from "./core";
import { usageStep } from "../app/usage";

// The banquet event order (144, 148). Every call answers with the whole
// BEO as the signed-in role may see it.
const beo = (eventId: string, rest = "") => at("events", eventId, `beo${rest}`);
const view = (path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown) =>
  request(beoViewSchema, path, method, body ?? {});
// A save of the BEO's own content: a workflow step for App usage analytics.
const saved = <T>(beoId: (result: T) => string | null) => (result: T) => {
  const id = beoId(result);
  if (id) usageStep("beo.saved", { kind: "beo", id });
  return result;
};
const savedView = saved<BeoView>((result) => result.id);

export const beoApi = {
  // The BEOs tab: every BEO the viewer may open.
  list: (filter: Partial<BeoListQuery> = {}) =>
    request(beoListRowSchema.array(), `/api/beos${query({ when: filter.when, status: filter.status, owner: filter.owner })}`),
  // With no signal, the copy kept for offline use: read-only, whatever
  // the person could do online.
  get: async (eventId: string) => {
    try {
      return await request(beoViewSchema, beo(eventId));
    } catch (error) {
      const cached = isNetworkError(error) ? await cachedBeo(eventId) : undefined;
      if (!cached) throw error;
      return { ...cached.beo, canEdit: false, canApprove: false, canRequestApproval: false, canCheckOff: false };
    }
  },
  generate: (eventId: string) => view(beo(eventId), "POST"),
  // A BEO built from a structured proposal: the editor's data,
  // Review changes (nothing written), and Save (the PDF's upload, then the document).
  structured: (eventId: string) => request(structuredBeoSchema, beo(eventId, "/structured")),
  resync: (eventId: string, document: StructuredDocument) =>
    request(z.object({ document: structuredDocumentSchema }), beo(eventId, "/structured/resync"), "POST", { document }),
  saveStart: (eventId: string, file: { fileName: string; size: number }) =>
    request(structuredBeoSaveTicketSchema, beo(eventId, "/structured/save"), "POST", file),
  saveComplete: (eventId: string, attachmentId: string, document: StructuredDocument) =>
    request(structuredBeoSchema, beo(eventId, "/structured/save/complete"), "POST", { attachmentId, document })
      .then(saved((result) => result.beoId)),
  // The BEO editor's lock, one editor at a time.
  editLock: (eventId: string, takeOver = false) =>
    request(proposalEditLockSchema, beo(eventId, "/structured/edit-lock"), "POST", { takeOver }),
  releaseEditLock: (eventId: string) => request(proposalEditLockSchema, beo(eventId, "/structured/edit-lock"), "DELETE"),
  // Import BEO: the reviewed values of a Word or PDF BEO.
  importFile: (input: BeoImportInput) => request(beoImportResultSchema, "/api/beos/import", "POST", input),
  saveNotes: (eventId: string, input: BeoNotesInput) => view(beo(eventId), "PATCH", input).then(savedView),
  requestApproval: (eventId: string) => view(beo(eventId, "/request-approval"), "POST"),
  approve: (eventId: string) => view(beo(eventId, "/approve"), "POST"),
  // Run of show.
  saveRunOfShow: (eventId: string, input: RunOfShowInput) => view(beo(eventId, "/run-of-show"), "PUT", input).then(savedView),
  // Setup and layout areas (147).
  createArea: (eventId: string, input: BeoAreaInput) => view(beo(eventId, "/areas"), "POST", input),
  updateArea: (eventId: string, areaId: string, input: BeoAreaUpdate) =>
    view(beo(eventId, `/areas/${areaId}`), "PATCH", input),
  archiveArea: (eventId: string, areaId: string) => view(beo(eventId, `/areas/${areaId}`), "DELETE"),
  scene: (eventId: string, areaId: string) =>
    request(beoSceneSchema, beo(eventId, `/areas/${areaId}/scene`)),
  saveScene: (eventId: string, areaId: string, scene: Record<string, unknown> | null) =>
    view(beo(eventId, `/areas/${areaId}/scene`), "PUT", { scene }),
  copyLayout: (eventId: string, input: LayoutCopyInput) => view(beo(eventId, "/layout/copy"), "POST", input),
  // Cleanup checklist.
  saveCleanup: (eventId: string, input: CleanupInput) => view(beo(eventId, "/cleanup"), "PUT", input),
  checkItem: (eventId: string, itemId: string, checked: boolean) =>
    view(beo(eventId, `/cleanup/${itemId}`), "PATCH", { checked }),
};
