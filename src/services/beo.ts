import {
  beoSceneSchema,
  beoViewSchema,
  type BeoAreaInput,
  type BeoAreaUpdate,
  type CleanupInput,
  type LayoutCopyInput,
} from "../../shared/beo";
import { beoListRowSchema, type BeoListQuery } from "../../shared/beo-list";
import { beoImportResultSchema, type BeoImportInput } from "../../shared/beo-import";
import { beoTemplateChoicesSchema, beoTemplateSchema, type BeoCreateInput } from "../../shared/document-template";
import { cachedBeo, isNetworkError } from "../offline/db";
import { structuredBeoSchema, type StructuredBeoSave } from "../../shared/structured-beo";
import type { StructuredDocument } from "../../shared/structured-document";
import { proposalEditLockSchema } from "../../shared/proposals";
import { z } from "zod";
import { structuredDocumentSchema } from "../../shared/structured-document";
import { at, query, request, requestLimited } from "./core";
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

export const beoApi = {
  // The BEOs tab: the BEOs the viewer may open, 500 at most.
  list: (filter: Partial<BeoListQuery> = {}) =>
    requestLimited(beoListRowSchema, `/api/beos${query({ when: filter.when, owner: filter.owner })}`),
  // With no signal, the copy kept for offline use: read-only, whatever
  // the person could do online.
  get: async (eventId: string) => {
    try {
      return await request(beoViewSchema, beo(eventId));
    } catch (error) {
      const cached = isNetworkError(error) ? await cachedBeo(eventId) : undefined;
      if (!cached) throw error;
      return { ...cached.beo, canEdit: false, canCheckOff: false };
    }
  },
  // `templateId`: another template than the one the event's type has.
  generate: (eventId: string, input: BeoCreateInput = {}) => view(beo(eventId), "POST", input),
  // The templates it can have, and one of them as published.
  templates: (eventId: string) => request(beoTemplateChoicesSchema, beo(eventId, "/templates")),
  template: (eventId: string, templateId: string) => request(beoTemplateSchema, beo(eventId, `/templates/${templateId}`)),
  // The BEO's document for its page and editor, Review changes (a newer
  // proposal version; nothing written), and Save.
  structured: async (eventId: string) => {
    try {
      return await request(structuredBeoSchema, beo(eventId, "/structured"));
    } catch (error) {
      const document = isNetworkError(error) ? (await cachedBeo(eventId))?.document : undefined;
      if (!document) throw error;
      return { ...document, canEdit: false };
    }
  },
  resync: (eventId: string, document: StructuredDocument) =>
    request(z.object({ document: structuredDocumentSchema }), beo(eventId, "/structured/resync"), "POST", { document }),
  saveStructured: (eventId: string, input: StructuredBeoSave) =>
    request(structuredBeoSchema, beo(eventId, "/structured/save"), "POST", input).then(saved((result) => result.beoId)),
  // The BEO editor's lock, one editor at a time.
  editLock: (eventId: string, takeOver = false) =>
    request(proposalEditLockSchema, beo(eventId, "/structured/edit-lock"), "POST", { takeOver }),
  releaseEditLock: (eventId: string) => request(proposalEditLockSchema, beo(eventId, "/structured/edit-lock"), "DELETE"),
  // Import BEO: the reviewed values of a Word or PDF BEO.
  importFile: (input: BeoImportInput) => request(beoImportResultSchema, "/api/beos/import", "POST", input),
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
