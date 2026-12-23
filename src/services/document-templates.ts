import { z } from "zod";
import {
  documentTemplateSchema,
  templateSummarySchema,
  type TemplateCopyInput,
  type TemplateCreateInput,
  type TemplateDraftInput,
} from "../../shared/document-template";
import { at, request, requestOrNone } from "./core";

// Company settings › Templates: the Admin's structured proposal and BEO
// templates, and everyone's personal proposal templates.
export const documentTemplatesApi = {
  list: () => request(templateSummarySchema.array(), "/api/document-templates"),
  get: (id: string) => request(documentTemplateSchema, at("document-templates", id)),
  create: (input: TemplateCreateInput) => request(documentTemplateSchema, "/api/document-templates", "POST", input),
  save: (id: string, input: TemplateDraftInput) => request(documentTemplateSchema, at("document-templates", id), "PUT", input),
  publish: (id: string) => request(documentTemplateSchema, at("document-templates", id, "publish"), "POST", {}),
  makeDefault: (id: string) => request(documentTemplateSchema, at("document-templates", id, "default"), "POST", {}),
  // Make my copy of a company proposal template; delete a personal one; Make
  // company template (the Admin).
  copy: (id: string, input: TemplateCopyInput) => request(documentTemplateSchema, at("document-templates", id, "copy"), "POST", input),
  archive: (id: string) => requestOrNone(z.null(), at("document-templates", id, "archive"), "POST", {}),
  promote: (id: string) => request(documentTemplateSchema, at("document-templates", id, "promote"), "POST", {}),
};
