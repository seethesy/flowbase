import { z } from "zod";
import {
  documentTemplateSchema,
  templateSummarySchema,
  type TemplateCopyInput,
  type TemplateCreateInput,
  type TemplateDraftInput,
  type TemplateEventTypesInput,
} from "../../shared/document-template";
import { at, request, requestOrNone } from "./core";

// Company settings › Company › Templates: the Admin's structured proposal and BEO
// templates; Settings › My Templates: a person's own proposal templates.
export const documentTemplatesApi = {
  list: () => request(templateSummarySchema.array(), "/api/document-templates"),
  get: (id: string) => request(documentTemplateSchema, at("document-templates", id)),
  create: (input: TemplateCreateInput) => request(documentTemplateSchema, "/api/document-templates", "POST", input),
  save: (id: string, input: TemplateDraftInput) => request(documentTemplateSchema, at("document-templates", id), "PUT", input),
  publish: (id: string) => request(documentTemplateSchema, at("document-templates", id, "publish"), "POST", {}),
  makeDefault: (id: string) => request(documentTemplateSchema, at("document-templates", id, "default"), "POST", {}),
  // The event types whose new BEOs start from it.
  setEventTypes: (id: string, input: TemplateEventTypesInput) => request(templateSummarySchema.array(), at("document-templates", id, "event-types"), "PUT", input),
  // A personal proposal template from scratch; Make My Copy of a company one, or
  // a duplicate of one's own; delete a personal one; Make company template (the
  // Admin).
  createMine: (input: TemplateCopyInput) => request(documentTemplateSchema, "/api/document-templates/mine", "POST", input),
  copy: (id: string, input: TemplateCopyInput) => request(documentTemplateSchema, at("document-templates", id, "copy"), "POST", input),
  archive: (id: string) => requestOrNone(z.null(), at("document-templates", id, "archive"), "POST", {}),
  promote: (id: string) => request(documentTemplateSchema, at("document-templates", id, "promote"), "POST", {}),
};
