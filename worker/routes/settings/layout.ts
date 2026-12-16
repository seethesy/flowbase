import { Hono } from "hono";
import { layoutDocSaveSchema, layoutKeySchema, layoutProblems } from "../../../shared/layout";
import { requirePermission } from "../../auth";
import { ApiError, parseBody, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { getLayout, resetLayout, saveLayout } from "../../records/settings/layout";
import { layoutAsRead } from "../../records/settings/layout-read";
import { NAV_LAYOUT_KEY } from "../../../shared/navigation-layout";
import { PALETTE_KEY } from "../../../shared/layout-palette";
import { unchanged } from "../../realtime";
import { can } from "../../../shared/policy";

// Saved page layouts. Everyone signed in (auth.read) reads a page's
// layout; only layout.edit (Admin) saves or resets it.
export function layoutRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const pageKey = (c: AppContext) => {
    const key = layoutKeySchema.safeParse(c.req.param("pageKey"));
    // The navigation arrangement and the saved colors
    // have their own routes.
    if (!key.success || key.data === NAV_LAYOUT_KEY || key.data === PALETTE_KEY) throw new ApiError(400, "INVALID_KEY", "Invalid page key.");
    return key.data;
  };
  // Renamed block and field-card ids read under their new ids, and
  // removed fields drop out; the page's next Save stores them that way. A
  // version 1 row reads as version 2.
  routes.get("/:pageKey", requirePermission("auth.read"), async (c) => {
    const key = pageKey(c);
    const saved = await record(c, (db, actor) => getLayout(db, key).then((layout) => ({ layout, manageSettings: can(actor, "settings.manage") })));
    if (!saved.layout) return c.json(null);
    const layout = layoutAsRead(key, saved.layout.layout);
    const visible = key.startsWith("settings.") && !saved.manageSettings ? { ...layout, fieldBoxes: {} } : layout;
    return c.json({ ...saved.layout, layout: visible });
  });
  routes.put("/:pageKey", requirePermission("layout.edit"), async (c) => {
    const key = pageKey(c);
    const body: unknown = await c.req.json().catch(() => undefined);
    // Saves are page grids, version 6: rows in px. Versions 1 to 4
    // are read and converted, never saved; a version 5 save (an open tab on the
    // older editor, rows as % of the screen) is stored as version 6.
    const version = body && typeof body === "object" ? (body as { version?: unknown }).version : undefined;
    if (version === 1 || version === 2 || version === 3 || version === 4)
      throw new ApiError(400, "INVALID_LAYOUT", "Layouts are saved as version 5 or 6 page grids.", {
        problems: [{ path: "version", message: "Layouts are saved as version 5 or 6 page grids." }],
      });
    const layout = await parseBody(c, layoutDocSaveSchema);
    // The grid's invariants, unknown fields, sources, operators or tables, a
    // low-contrast color pair, or too many cards: 400 naming the path, nothing saved.
    const problems = layoutProblems(key, layout);
    if (problems.length) throw new ApiError(400, "INVALID_LAYOUT", problems[0].message, { problems });
    return c.json(await record(c, (db, actor) => saveLayout(db, actor, key, layout)));
  });
  routes.delete("/:pageKey", requirePermission("layout.edit"), async (c) => {
    const key = pageKey(c);
    if ((await record(c, (db, actor) => resetLayout(db, actor, key))) === false) unchanged(c);
    return c.body(null, 204);
  });
  return routes;
}
