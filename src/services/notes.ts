import { noteDocSchema, noteDocSummarySchema, placeNotesSchema, tabNoteCountsSchema, type NoteCreate, type NotePlace, type NoteSave } from "../../shared/notes";
import { versionContentSchema, versionEntrySchema, type VersionRestore } from "../../shared/version-history";
import { query, request, requestPage } from "./core";

// Notes docs: a place's lists, one note, and its saves and history.
export const notesApi = {
  // A place's Company notes and the person's own there.
  places: (place: NotePlace) => request(placeNotesSchema, `/api/notes/places/${place.kind}/${place.key}`),
  // The Marketing tabs that hold notes for the reader, with their counts.
  tabs: () => request(tabNoteCountsSchema, "/api/notes/tabs"),
  pinned: () => request(noteDocSchema.nullable(), "/api/notes/pinned"),
  get: (id: string) => request(noteDocSchema, `/api/notes/${id}`),
  // A Note on a page: its doc, made from the layout's text on first read.
  forSource: (pageKey: string, itemId: string) => request(noteDocSchema, "/api/notes/source", "POST", { pageKey, itemId }),
  create: (input: NoteCreate) => request(noteDocSchema, "/api/notes", "POST", input),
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
