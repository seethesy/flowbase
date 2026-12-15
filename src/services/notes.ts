import { z } from "zod";
import { noteDocSchema, noteDocSummarySchema, type NoteSave } from "../../shared/notes";
import { versionContentSchema, versionEntrySchema, type VersionRestore } from "../../shared/version-history";
import { query, request, requestPage } from "./core";

// Notes docs.
export const notesApi = {
  list: () => request(z.array(noteDocSummarySchema), "/api/notes"),
  pinned: () => request(noteDocSchema.nullable(), "/api/notes/pinned"),
  get: (id: string) => request(noteDocSchema, `/api/notes/${id}`),
  // A Note on a page: its doc, made from the layout's text on first read.
  forSource: (pageKey: string, itemId: string) => request(noteDocSchema, "/api/notes/source", "POST", { pageKey, itemId }),
  create: (title: string) => request(noteDocSchema, "/api/notes", "POST", { title }),
  save: (id: string, input: NoteSave) => request(noteDocSchema, `/api/notes/${id}`, "PUT", input),
  rename: (id: string, title: string) => request(noteDocSchema, `/api/notes/${id}`, "PATCH", { title }),
  archive: (id: string) => request(noteDocSummarySchema, `/api/notes/${id}/archive`, "POST"),
  restore: (id: string) => request(noteDocSummarySchema, `/api/notes/${id}/restore`, "POST"),
  pin: (id: string) => request(noteDocSchema, `/api/notes/${id}/pin`, "POST"),
  unpin: (id: string) => request(noteDocSchema, `/api/notes/${id}/unpin`, "POST"),
  // History: sittings newest first, a version's text, Restore.
  history: (id: string, cursor?: string) => requestPage(versionEntrySchema, `/api/notes/${id}/history${query({ cursor })}`),
  version: (id: string, versionId: string) => request(versionContentSchema, `/api/notes/${id}/versions/${versionId}`),
  restoreVersion: (id: string, versionId: string, input: VersionRestore) =>
    request(noteDocSchema, `/api/notes/${id}/versions/${versionId}/restore`, "POST", input),
};
