import { z } from "zod";
import {
  emailFillSchema,
  emailTemplateSchema,
  type EmailAudience,
  type EmailTarget,
  type EmailTemplateInput,
} from "../../shared/email-templates";
import { request, requestOrNone } from "./core";

// Email templates and drafting from an event, a lead or an influencer.
const path = (...parts: string[]) => ["/api/email-templates", ...parts.map(encodeURIComponent)].join("/");
export const emailTemplatesApi = {
  list: (audience?: EmailAudience) =>
    request(z.array(emailTemplateSchema), audience ? `/api/email-templates?audience=${audience}` : "/api/email-templates"),
  create: (input: EmailTemplateInput) => request(emailTemplateSchema, path(), "POST", input),
  update: (id: string, input: EmailTemplateInput) => request(emailTemplateSchema, path(id), "PUT", input),
  archive: (id: string) => requestOrNone(z.null(), path(id, "archive"), "POST", {}),
  // Make company template (the Admin).
  promote: (id: string) => request(emailTemplateSchema, path(id, "promote"), "POST", {}),
  fill: (target: EmailTarget) => request(emailFillSchema, target.influencerId
    ? `/api/email-templates/fill?influencerId=${encodeURIComponent(target.influencerId)}`
    : target.leadId
      ? `/api/email-templates/fill?leadId=${encodeURIComponent(target.leadId)}`
      : `/api/email-templates/fill?eventId=${encodeURIComponent(target.eventId ?? "")}`),
  // An event's or a lead's draft comes back as the communication logged; an influencer's as
  // the activity entry.
  used: (id: string, target: EmailTarget) => request(z.unknown(), path(id, "used"), "POST", target),
  // The same for an email written without a template.
  drafted: (target: EmailTarget, subject: string) => request(z.unknown(), path("used"), "POST", { ...target, subject }),
};
