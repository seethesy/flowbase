import { areaNoteListSchema, areaNoteSchema, type AreaNoteKey } from "../../shared/area-notes";
import { request } from "./core";

// Shared area notes.
export const areaNotesApi = {
  // Every tab note with text (Marketing › Notes).
  list: () => request(areaNoteListSchema, "/api/area-notes"),
  get: (key: AreaNoteKey) => request(areaNoteSchema, `/api/area-notes/${encodeURIComponent(key)}`),
  save: (key: AreaNoteKey, body: string) =>
    request(areaNoteSchema, `/api/area-notes/${encodeURIComponent(key)}`, "PUT", { body }),
};
