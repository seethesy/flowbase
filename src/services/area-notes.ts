import { areaNoteListSchema, areaNoteSchema, type AreaNoteKey } from "../../shared/area-notes";
import { request } from "./core";

// Shared area notes (FLOW-341 A2).
export const areaNotesApi = {
  // FLOW-853: every tab note with text (Marketing › Notes).
  list: () => request(areaNoteListSchema, "/api/area-notes"),
  get: (key: AreaNoteKey) => request(areaNoteSchema, `/api/area-notes/${encodeURIComponent(key)}`),
  save: (key: AreaNoteKey, body: string) =>
    request(areaNoteSchema, `/api/area-notes/${encodeURIComponent(key)}`, "PUT", { body }),
};
