import { Hono } from "hono";
import { paletteSchema } from "../../../shared/layout-palette";
import { requirePermission } from "../../auth";
import { parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { loadPalette, savePalette } from "../../records/settings/layout-palette";

// The Admin's saved colors for the live-edit color controls.
// Everyone signed in reads them (the palette shows in every Admin's Style
// controls); layout.edit (Admin) saves them, as part of the live-edit Save.
export function layoutPaletteRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("auth.read"), async (c) => c.json({ palette: await record(c, (db) => loadPalette(db)) }));
  routes.put("/", requirePermission("layout.edit"), async (c) => {
    const palette = await parseBody(c, paletteSchema);
    return c.json({ palette: await record(c, (db, actor) => savePalette(db, actor, palette)) });
  });
  return routes;
}
