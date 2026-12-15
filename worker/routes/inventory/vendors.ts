import { getItemsByIds } from "../../records/inventory/inventory";
import { Hono } from "hono";
import { vendorInputSchema, vendorMarketingStatusSchema, vendorTypeSchema } from "../../../shared/vendors";
import { requireActor, requireAnyPermission, requirePermission, type ResolveActor } from "../../auth";
import {
  archiveRoutes,
  historyRoute,
  idParam,
  pageRequest,
  parseBody,
  queryParam,
  queryList,
  recordRunner,
  sendPage,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  createVendor,
  getVendor,
  listVendors,
  setVendorArchived,
  updateVendor,
  vendorHistory,
} from "../../records/inventory/vendors";

// Vendor and distributor directory, mounted at /api/vendors. Every
// signed-in user with vendors.read sees it; vendors.write edits it, and
// marketing.write the partner types. There is
// no route or field for a portal password.
export function vendorRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));

  routes.get("/", requirePermission("vendors.read"), async (c) => {
    return sendPage(
      c,
      await record(c, (db, actor) =>
        listVendors(
          db,
          actor,
          {
            archived: c.req.query("archived") === "true",
            search: queryParam(c, "search"),
            types: queryList(c, "type", vendorTypeSchema),
            marketingStatuses: queryList(c, "marketingStatus", vendorMarketingStatusSchema),
          },
          pageRequest(c),
        ),
      ),
    );
  });
  routes.get("/:id", requirePermission("vendors.read"), async (c) => {
    const id = idParam(c, "Vendor");
    return c.json(await record(c, (db, actor) => getVendor(db, actor, id)));
  });
  routes.get("/:id/items", requirePermission("vendors.read"), requirePermission("inventory.read"), async (c) =>
    c.json(await record(c, async (db, actor) => {
      const vendor = await getVendor(db, actor, idParam(c, "Vendor"));
      return getItemsByIds(db, actor, vendor.items.map((item) => item.id));
    })));
  historyRoute(routes, record, { path: "/:id", what: "Vendor", guard: requirePermission("vendors.read"), read: vendorHistory });
  // marketing.write may add and edit the partner types only
  // (requireVendorWrite in the record module checks the type).
  routes.post("/", requireAnyPermission("vendors.write", "marketing.write"), async (c) => {
    const input = await parseBody(c, vendorInputSchema);
    return c.json(
      await record(c, (db, actor) => createVendor(db, actor, input)),
      201,
    );
  });
  routes.put("/:id", requireAnyPermission("vendors.write", "marketing.write"), async (c) => {
    const id = idParam(c, "Vendor");
    const input = await parseBody(c, vendorInputSchema);
    return c.json(
      await record(c, (db, actor) => updateVendor(db, actor, id, input)),
    );
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Vendor", guard: requirePermission("vendors.write"), set: setVendorArchived });
  return routes;
}
