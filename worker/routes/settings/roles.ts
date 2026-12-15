import { Hono } from "hono";
import { z } from "zod";
import { isBuiltinRole, roleKeySchema, roleSchema } from "../../../shared/access";
import { requirePermission } from "../../auth";
import { ApiError, forbidden, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { createRole, readRoleHolders, readRoles, reassignAndArchiveRole, setRoleArchived, updateRole } from "../../records/settings/permissions";

// Stored roles. Everyone signed in reads them, because every screen
// shows role names and the browser resolves a custom role's behavior; only
// users.manage (Admin) adds, changes, archives or restores one, audit-logged.
const label = z.string().trim().min(1, "A role needs a name.").max(60);
const createSchema = z.object({ key: roleKeySchema, label, basedOn: roleSchema });
const patchSchema = z
  .object({ label: label.optional(), basedOn: roleSchema.optional(), sortOrder: z.number().int().min(0).max(10_000).optional() })
  .strict();

function keyParam(key: string | undefined) {
  const parsed = roleKeySchema.safeParse(key);
  if (!parsed.success) throw new ApiError(404, "NOT_FOUND", "Role not found.");
  return parsed.data;
}

export function roleRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("auth.read"), async (c) => c.json(await record(c, (db) => readRoles(db))));
  routes.get("/holders", requirePermission("users.manage"), async (c) => {
    if (c.get("actor").role !== "admin") throw forbidden();
    return c.json(await record(c, (db) => readRoleHolders(db)));
  });
  routes.post("/", requirePermission("users.manage"), async (c) => {
    if (c.get("actor").role !== "admin") throw forbidden();
    const input = await parseBody(c, createSchema);
    return c.json(await record(c, (db, actor) => createRole(db, actor, input)), 201);
  });
  routes.patch("/:key", requirePermission("users.manage"), async (c) => {
    if (c.get("actor").role !== "admin") throw forbidden();
    const key = keyParam(c.req.param("key"));
    const patch = await parseBody(c, patchSchema);
    // Admin keeps its name's meaning: it can't be renamed away from Admin.
    if (key === "admin" && patch.label !== undefined && patch.label.trim().toLowerCase() !== "admin")
      throw new ApiError(400, "INVALID_ROLE", "Admin can't be renamed.");
    if (isBuiltinRole(key) && patch.basedOn !== undefined && patch.basedOn !== key)
      throw new ApiError(400, "INVALID_ROLE", "A built-in role's behavior can't be changed.");
    return c.json(await record(c, (db, actor) => updateRole(db, actor, key, patch)));
  });
  for (const [action, archived] of [["archive", true], ["restore", false]] as const)
    routes.post(`/:key/${action}`, requirePermission("users.manage"), async (c) => {
      if (c.get("actor").role !== "admin") throw forbidden();
      const key = keyParam(c.req.param("key"));
      if (key === "admin") throw new ApiError(400, "INVALID_ROLE", "Admin can't be removed.");
      return c.json(await record(c, (db, actor) => setRoleArchived(db, actor, key, archived)));
    });
  routes.post("/:key/reassign-and-archive", requirePermission("users.manage"), async (c) => {
    if (c.get("actor").role !== "admin") throw forbidden();
    const key = keyParam(c.req.param("key"));
    const { targetRole } = await parseBody(c, z.object({ targetRole: roleKeySchema }));
    return c.json(await record(c, (db, actor) => reassignAndArchiveRole(db, actor, key, targetRole)));
  });
  return routes;
}
