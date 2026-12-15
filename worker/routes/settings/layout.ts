import { Hono } from "hono";
import { layoutDocSaveSchema, layoutKeySchema, layoutProblems, type LayoutDoc } from "../../../shared/layout";
import { liveEditRenames, renameLayoutDoc } from "../../../shared/live-edit-renames";
import type { LiveEditManifest } from "../../../shared/live-edit-orphans";
import manifestJson from "../../../shared/generated/live-edit-keys.json";
import { requirePermission } from "../../auth";
import { ApiError, parseBody, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { getLayout, resetLayout, saveLayout } from "../../records/settings/layout";
import { NAV_LAYOUT_KEY } from "../../../shared/navigation-layout";
import { PALETTE_KEY } from "../../../shared/layout-palette";
import { unchanged } from "../../realtime";
import { can } from "../../../shared/policy";
import { closeUp } from "../../../shared/page-grid";

// Every layout block id the code has (FLOW-277), built by scripts/live-edit-keys.mjs.
const manifest = manifestJson as LiveEditManifest;

// A built-in block the code no longer has leaves its cell empty (FLOW-319): it
// isn't sent, so the page grid never waits for it. The orphan report still
// lists it from the saved row.
function withoutDroppedBuiltins(pageKey: string, doc: LayoutDoc): LayoutDoc {
  const known = manifest.layout[pageKey]?.blocks;
  if (!known) return doc;
  return { ...doc, blocks: doc.blocks.filter((block) => block.kind !== "builtin" || known.includes(block.id)) };
}

// FLOW-853: on the Marketing pages a built-in taken out for good (removed
// blocks in shared/live-edit-renames.ts) closes up instead of leaving its cell
// empty, so the old Notes and Canva designs cards leave no gap and the other
// cards keep their places.
function withRemovedClosed(pageKey: string, doc: LayoutDoc): LayoutDoc {
  if (!pageKey.startsWith("marketing.")) return doc;
  const prefix = `${pageKey}/`;
  const known = manifest.layout[pageKey]?.blocks ?? [];
  const ids = liveEditRenames.removed.blocks
    .filter((entry) => entry.startsWith(prefix))
    .map((entry) => entry.slice(prefix.length))
    .filter((id) => !known.includes(id));
  return ids.length ? closeUp(doc, new Set(ids)) : doc;
}

// Saved page layouts (FLOW-253). Everyone signed in (auth.read) reads a page's
// layout; only layout.edit (Admin) saves or resets it.
export function layoutRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const pageKey = (c: AppContext) => {
    const key = layoutKeySchema.safeParse(c.req.param("pageKey"));
    // The navigation arrangement (FLOW-405) and the saved colors (FLOW-456)
    // have their own routes.
    if (!key.success || key.data === NAV_LAYOUT_KEY || key.data === PALETTE_KEY) throw new ApiError(400, "INVALID_KEY", "Invalid page key.");
    return key.data;
  };
  // Renamed block and field-card ids (FLOW-277) read under their new ids; the
  // page's next Save stores them that way. A version 1 row reads as version 2.
  routes.get("/:pageKey", requirePermission("auth.read"), async (c) => {
    const key = pageKey(c);
    const saved = await record(c, (db, actor) => getLayout(db, key).then((layout) => ({ layout, manageSettings: can(actor, "settings.manage") })));
    if (!saved.layout) return c.json(null);
    const layout = withoutDroppedBuiltins(key, withRemovedClosed(key, renameLayoutDoc(key, saved.layout.layout, liveEditRenames)));
    const visible = key.startsWith("settings.") && !saved.manageSettings ? { ...layout, fieldBoxes: {} } : layout;
    return c.json({ ...saved.layout, layout: visible });
  });
  routes.put("/:pageKey", requirePermission("layout.edit"), async (c) => {
    const key = pageKey(c);
    const body: unknown = await c.req.json().catch(() => undefined);
    // Saves are page grids, version 6 (FLOW-528): rows in px. Versions 1 to 4
    // are read and converted, never saved; a version 5 save (an open tab from
    // before FLOW-528, rows as % of the screen) is stored as version 6.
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
