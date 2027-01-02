import { Hono } from "hono";
import { automatedEmailsPatchSchema, clientEmailKindSchema } from "../../../shared/client-emails";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { ApiError, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { unchanged } from "../../realtime";
import { getAutomatedEmails, saveAutomatedEmails, sendTestEmail } from "../../records/settings/automated-emails";

// /api/automated-emails: Company Settings › Company › Templates › Automated Emails, for
// Admins and Sales Managers (email_templates.manage).
//   GET  /             the switches, the templates and how sending is set up
//   PUT  /             change the switches named
//   POST /<kind>/test  Send Me a Test: that email, to the signed-in person only
export function automatedEmailRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const manager = requirePermission("email_templates.manage");
  routes.get("/", manager, async (c) => c.json(await record(c, (db, actor) => getAutomatedEmails(db, c.env, actor))));
  routes.put("/", manager, async (c) => {
    const patch = await parseBody(c, automatedEmailsPatchSchema);
    return c.json(await record(c, (db, actor) => saveAutomatedEmails(db, c.env, actor, patch)));
  });
  routes.post("/:kind/test", manager, async (c) => {
    const kind = clientEmailKindSchema.safeParse(c.req.param("kind"));
    if (!kind.success) throw new ApiError(404, "NOT_FOUND", "API route not found.");
    // A test changes nothing anyone else sees.
    unchanged(c);
    return c.json(await record(c, (db, actor) => sendTestEmail(db, c.env, actor, kind.data)));
  });
  return routes;
}
