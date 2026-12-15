import { guideSchema, guideSummarySchema, type GuideInput, type GuideUpdate } from "../../shared/help-guides";
import { z } from "zod";
import { request } from "./core";

// Help guides.
const base = "/api/help-guides";
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
export const helpGuidesApi = {
  // Help's list; `all` is Manage guides' (Admins), drafts included.
  list: (all = false) => request(guideSummarySchema.array(), all ? `${base}?all=true` : base),
  get: (id: string) => request(guideSchema, one(id)),
  create: (input: GuideInput) => request(guideSchema, base, "POST", input),
  update: (id: string, input: GuideUpdate) => request(guideSchema, one(id), "PUT", input),
  reorder: (ids: string[]) => request(guideSummarySchema.array(), `${base}/reorder`, "POST", { ids }),
  archive: (id: string) => request(z.object({ id: z.string(), archived: z.boolean() }), `${one(id)}/archive`, "POST", {}),
};
