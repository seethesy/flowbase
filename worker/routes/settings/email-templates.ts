import { Hono } from "hono";
import { emailAudienceSchema, emailDraftedSchema, emailTemplateInputSchema, emailUsedSchema } from "../../../shared/email-templates";
import { id as uuid } from "../../../shared/schema-primitives";
import { requireActor, requireAnyPermission, type ResolveActor } from "../../auth";
import { ApiError, idParam, parseBody, queryParam, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import {
  archiveEmailTemplate,
  createEmailTemplate,
  emailFillForEvent,
  emailFillForLead,
  emailFillForInfluencer,
  listEmailTemplates,
  noteEmailDrafted,
  noteInfluencerEmailDrafted,
  promoteEmailTemplate,
  updateEmailTemplate,
} from "../../records/settings/email-templates";

// /api/email-templates: Company settings › Company › Templates › Email templates,
// Settings › My Templates, and drafting an email from an event or lead. Who may
// read and change each template is checked in the record functions: company
// templates by their audience's managers (Clients: email_templates.manage; Influencers:
// marketing.write), personal ones by their owner, anyone who drafts that
// audience's emails.
export function emailTemplateRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const templateId = (c: AppContext) => idParam(c, "Email template");
  // The route guards are the outer rule; the record functions check the
  // template's own audience.
  const reader = requireAnyPermission("clients.read", "marketing.read");
  routes.get("/", reader, async (c) => {
    const given = queryParam(c, "audience");
    const audience = given === undefined ? undefined : emailAudienceSchema.safeParse(given);
    if (audience && !audience.success) throw new ApiError(400, "INVALID_REQUEST", "Unknown audience.");
    return c.json(await record(c, (db, actor) => listEmailTemplates(db, actor, audience?.data)));
  });
  // ?eventId= or ?leadId= fills a Clients template; ?influencerId= an
  // Influencers one.
  // The record functions check the audience's own permission.
  routes.get("/fill", reader, async (c) => {
    const influencerId = c.req.query("influencerId");
    if (influencerId !== undefined) {
      const id = uuid.safeParse(influencerId);
      if (!id.success) throw new ApiError(400, "INVALID_REQUEST", "Invalid influencer id.");
      return c.json(await record(c, (db, actor) => emailFillForInfluencer(db, actor, id.data)));
    }
    const leadId = c.req.query("leadId");
    if (leadId !== undefined) {
      const id = uuid.safeParse(leadId);
      if (!id.success) throw new ApiError(400, "INVALID_REQUEST", "Invalid lead id.");
      return c.json(await record(c, (db, actor) => emailFillForLead(db, actor, id.data)));
    }
    const eventId = uuid.safeParse(c.req.query("eventId"));
    if (!eventId.success) throw new ApiError(400, "INVALID_REQUEST", "Invalid event id.");
    return c.json(await record(c, (db, actor) => emailFillForEvent(db, actor, eventId.data)));
  });
  routes.post("/", reader, async (c) => {
    const input = await parseBody(c, emailTemplateInputSchema);
    return c.json(await record(c, (db, actor) => createEmailTemplate(db, actor, input)), 201);
  });
  routes.put("/:id", reader, async (c) => {
    const id = templateId(c);
    const input = await parseBody(c, emailTemplateInputSchema);
    return c.json(await record(c, (db, actor) => updateEmailTemplate(db, actor, id, input)));
  });
  routes.post("/:id/archive", reader, async (c) => {
    const id = templateId(c);
    await record(c, (db, actor) => archiveEmailTemplate(db, actor, id));
    return c.body(null, 204);
  });
  // Make company template: the Admin copies someone's personal template.
  routes.post("/:id/promote", requireAnyPermission("settings.manage"), async (c) => {
    const id = templateId(c);
    return c.json(await record(c, (db, actor) => promoteEmailTemplate(db, actor, id)), 201);
  });
  // An email written without a template: noted with its subject.
  const drafter = requireAnyPermission("clients.write", "marketing.read");
  routes.post("/used", drafter, async (c) => {
    const drafted = await parseBody(c, emailDraftedSchema);
    if ("influencerId" in drafted) {
      return c.json(await record(c, (db, actor) => noteInfluencerEmailDrafted(db, actor, drafted.influencerId, { subject: drafted.subject })), 201);
    }
    return c.json(await record(c, (db, actor) => noteEmailDrafted(db, actor, "leadId" in drafted ? { leadId: drafted.leadId } : { eventId: drafted.eventId }, { subject: drafted.subject })), 201);
  });
  routes.post("/:id/used", drafter, async (c) => {
    const id = templateId(c);
    const used = await parseBody(c, emailUsedSchema);
    if ("influencerId" in used) {
      return c.json(await record(c, (db, actor) => noteInfluencerEmailDrafted(db, actor, used.influencerId, { templateId: id })), 201);
    }
    return c.json(await record(c, (db, actor) => noteEmailDrafted(db, actor, "leadId" in used ? { leadId: used.leadId } : { eventId: used.eventId }, { templateId: id })), 201);
  });
  return routes;
}
