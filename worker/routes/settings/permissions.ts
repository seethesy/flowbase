import { Hono } from "hono";
import { z } from "zod";
import { matrixProblem, matrixSchema } from "../../../shared/role-permissions";
import { navHiddenProblem, navVisibilitySchema } from "../../../shared/nav-visibility-schema";
import manifestJson from "../../../shared/generated/live-edit-keys.json";
import { requirePermission } from "../../auth";
import { ApiError, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { loadMatrix, readRoles, saveMatrix } from "../../records/settings/permissions";
import { loadNavHidden, saveNavHidden } from "../../records/settings/nav-visibility";
import { normalizeNavHidden, type NavHidden } from "../../../shared/nav-visibility";
import { customNavKeys } from "../../../shared/navigation-layout";
import { navLayoutProblem, navLayoutSchema, navTabChangesSchema } from "../../../shared/navigation-layout-schema";
import { changeNavTabs, loadNavLayout, resetNavLayout, saveNavLayout } from "../../records/settings/navigation-layout";
import type { DbLike } from "../../db/client";

// Every sidebar heading and tab key, from the live-edit manifest.
const navKeys = new Set((manifestJson as { nav: string[] }).nav);
// A saved key for a tab that was since removed (e.g. Inventory ›
// Purchasing) is left out, so the Admin's next save isn't refused for it.
// The Admin's custom headings and tabs are keys too.
const knownKeys = async (db: DbLike) => new Set([...navKeys, ...customNavKeys(await loadNavLayout(db))]);
const onlyKnown = (hidden: NavHidden, known: ReadonlySet<string>): NavHidden =>
  normalizeNavHidden(Object.fromEntries(Object.entries(hidden).map(([role, keys]) => [role, keys.filter((key) => known.has(key))])));

// Roles and permissions. Everyone signed in reads the matrix, because
// the browser evaluates the same policy to show or hide screens; only roles.manage
// (Software Engineer) saves it. A saved matrix applies from the next request.
export function permissionRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // The browser's sidebar setting, the stored roles and
  // the navigation arrangement ride along, saving it requests.
  routes.get("/", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, async (db) => ({ matrix: await loadMatrix(db), navHidden: await loadNavHidden(db), roles: await readRoles(db), navLayout: await loadNavLayout(db) }))));
  routes.put("/", requirePermission("roles.manage"), async (c) => {
    const { matrix } = await parseBody(c, z.object({ matrix: matrixSchema }));
    // Admin is locked to Write on every area, and a level must be one the area
    // offers: 400, nothing saved.
    const problem = matrixProblem(matrix);
    if (problem) throw new ApiError(400, "INVALID_PERMISSIONS", problem);
    return c.json({ matrix: await record(c, (db, actor) => saveMatrix(db, actor, matrix)) });
  });
  // Which roles see each sidebar heading and tab. Everyone signed in
  // reads it, because the browser builds the sidebar from it; only
  // navigation.manage (Software Engineer) saves it.
  // It only hides navigation: the API above still answers by area.
  routes.get("/navigation", requirePermission("auth.read"), async (c) =>
    c.json({ hidden: await record(c, async (db) => onlyKnown(await loadNavHidden(db), await knownKeys(db))) }));
  routes.put("/navigation", requirePermission("navigation.manage"), async (c) => {
    const { hidden } = await parseBody(c, navVisibilitySchema);
    const problem = navHiddenProblem(hidden, await record(c, (db) => knownKeys(db)));
    if (problem) throw new ApiError(400, "INVALID_NAV_VISIBILITY", problem);
    return c.json({ hidden: await record(c, (db, actor) => saveNavHidden(db, actor, hidden)) });
  });
  // The arrangement of headings and tabs: everyone signed in reads it with the
  // matrix above; navigation.manage saves or resets it.
  routes.get("/navigation-layout", requirePermission("auth.read"), async (c) =>
    c.json({ layout: await record(c, (db) => loadNavLayout(db)) }));
  routes.put("/navigation-layout", requirePermission("navigation.manage"), async (c) => {
    const layout = await parseBody(c, navLayoutSchema);
    const problem = navLayoutProblem(layout, navKeys);
    if (problem) throw new ApiError(400, "INVALID_NAV_LAYOUT", problem);
    return c.json({ layout: await record(c, (db, actor) => saveNavLayout(db, actor, layout)) });
  });
  // Delete and rename the custom tabs (Developer › Navigation's
  // Save, before the arrangement): their pages, wording and who-sees keys go
  // or move with them, in one transaction. Answers with both settings.
  routes.post("/navigation-layout/tabs", requirePermission("navigation.manage"), async (c) => {
    const changes = await parseBody(c, navTabChangesSchema);
    return c.json(await record(c, (db, actor) => changeNavTabs(db, actor, changes, navKeys)));
  });
  routes.delete("/navigation-layout", requirePermission("navigation.manage"), async (c) => {
    await record(c, (db, actor) => resetNavLayout(db, actor));
    return c.body(null, 204);
  });
  return routes;
}
