import { Hono } from "hono";
import { templateCopySchema, templateCreateSchema, templateDraftSchema, templateEventTypesSchema } from "../../../shared/document-template";
import { requireAnyPermission, requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { archiveTemplate, copyTemplate, createPersonalTemplate, createTemplate, getTemplate, listTemplates, promoteTemplate, publishTemplate, saveTemplateDraft, setDefaultTemplate, setTemplateEventTypes } from "../../records/settings/document-templates";

// /api/document-templates: Company settings › Company › Templates and Settings › My
// Templates. Company templates are the Admin's (settings.manage); anyone who
// writes proposals (proposals.write) keeps personal proposal templates, checked
// per template in the record functions. A structured proposal reads its template version
// through /api/proposals.
export function documentTemplateRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const admin = requirePermission("settings.manage");
  const guard = requireAnyPermission("settings.manage", "proposals.write");
  const templateId = (c: AppContext) => idParam(c, "Template");
  routes.get("/", guard, async (c) => c.json(await record(c, (db, actor) => listTemplates(db, actor))));
  routes.post("/", admin, async (c) => {
    const input = await parseBody(c, templateCreateSchema);
    return c.json(await record(c, (db, actor) => createTemplate(db, actor, input, c.env ?? {})), 201);
  });
  // A personal proposal template from scratch.
  routes.post("/mine", requirePermission("proposals.write"), async (c) => {
    const input = await parseBody(c, templateCopySchema);
    return c.json(await record(c, (db, actor) => createPersonalTemplate(db, actor, input, c.env ?? {})), 201);
  });
  routes.get("/:id", guard, async (c) => c.json(await record(c, (db, actor) => getTemplate(db, actor, templateId(c), c.env ?? {}))));
  routes.put("/:id", guard, async (c) => {
    const id = templateId(c);
    const input = await parseBody(c, templateDraftSchema);
    return c.json(await record(c, (db, actor) => saveTemplateDraft(db, actor, id, input, c.env ?? {})));
  });
  routes.post("/:id/publish", guard, async (c) => {
    const id = templateId(c);
    return c.json(await record(c, (db, actor) => publishTemplate(db, actor, id, c.env ?? {})));
  });
  routes.post("/:id/default", admin, async (c) => {
    const id = templateId(c);
    return c.json(await record(c, (db, actor) => setDefaultTemplate(db, actor, id, c.env ?? {})));
  });
  // The event types whose new BEOs start from it.
  routes.put("/:id/event-types", admin, async (c) => {
    const id = templateId(c);
    const input = await parseBody(c, templateEventTypesSchema);
    return c.json(await record(c, (db, actor) => setTemplateEventTypes(db, actor, id, input)));
  });
  // Make My Copy of a published company proposal template, or a duplicate of
  // one's own.
  routes.post("/:id/copy", requirePermission("proposals.write"), async (c) => {
    const id = templateId(c);
    const input = await parseBody(c, templateCopySchema);
    return c.json(await record(c, (db, actor) => copyTemplate(db, actor, id, input, c.env ?? {})), 201);
  });
  // Delete a personal template (its owner).
  routes.post("/:id/archive", guard, async (c) => {
    const id = templateId(c);
    await record(c, (db, actor) => archiveTemplate(db, actor, id));
    return c.body(null, 204);
  });
  // Make company template (the Admin).
  routes.post("/:id/promote", admin, async (c) => {
    const id = templateId(c);
    return c.json(await record(c, (db, actor) => promoteTemplate(db, actor, id, c.env ?? {})), 201);
  });
  return routes;
}
