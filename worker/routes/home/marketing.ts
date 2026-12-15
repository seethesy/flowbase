import { Hono } from "hono";
import { canvaDesignInputSchema, canvaDesignPatchSchema, designTabSchema, socialLinksInputSchema } from "../../../shared/marketing";
import { marketingEventsFilterSchema } from "../../../shared/marketing-events";
import { marketingOrderInputSchema, marketingOrderStatusChangeSchema, marketingOrderStatusSchema } from "../../../shared/marketing-orders";
import { eventStatusSchema } from "../../../shared/core-records";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { id as uuid } from "../../../shared/schema-primitives";
import { ApiError, archiveRoutes, idParam, notFound, parseBody, queryList, queryParam, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { createCanvaDesign, listCanvaDesigns, setCanvaDesignArchived, updateCanvaDesign } from "../../records/home/canva-designs";
import { listMarketingEvents } from "../../records/home/marketing-events";
import {
  changeMarketingOrderStatus,
  createMarketingOrder,
  getMarketingOrder,
  listMarketingOrders,
  setMarketingOrderArchived,
  updateMarketingOrder,
} from "../../records/home/marketing-orders";
import { getSocialLinks, saveSocialLinks } from "../../records/home/marketing-socials";
import { listSocialLeads } from "../../records/home/influencers";

// Marketing's own records (E19): the social channel links (FLOW-780), the
// Canva design links (FLOW-781), the Events tab's rows (FLOW-790) and the UPS
// orders (FLOW-792). marketing.read reads them; marketing.write changes them.
export function marketingRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));

  routes.get("/socials", requirePermission("marketing.read"), async (c) =>
    c.json(await record(c, (db) => getSocialLinks(db))));
  routes.put("/socials", requirePermission("marketing.write"), async (c) => {
    const input = await parseBody(c, socialLinksInputSchema);
    return c.json(await record(c, (db, actor) => saveSocialLinks(db, actor, input)));
  });

  // Social leads (FLOW-783): leads whose source is a social channel, shown on
  // the Influencers tab. Marketing roles see them all; lead-scoped roles see
  // the leads they may see anyway.
  routes.get("/social-leads", requirePermission("marketing.read"), async (c) =>
    c.json(await record(c, (db, actor) => listSocialLeads(db, actor))));

  // ?tab=<Marketing tab> or ?eventId=<event>: one of the two; FLOW-853:
  // ?all=true, every design (Marketing › Overview).
  routes.get("/designs", requirePermission("marketing.read"), async (c) => {
    if (queryParam(c, "all") === "true") return c.json(await record(c, (db, actor) => listCanvaDesigns(db, actor, { all: true })));
    const eventId = queryParam(c, "eventId");
    if (eventId) {
      const id = uuid.safeParse(eventId);
      if (!id.success) throw notFound("Event");
      return c.json(await record(c, (db, actor) => listCanvaDesigns(db, actor, { eventId: id.data })));
    }
    const tab = designTabSchema.safeParse(queryParam(c, "tab") ?? "overview");
    if (!tab.success) throw new ApiError(400, "INVALID_REQUEST", "Pick a Marketing tab.");
    return c.json(await record(c, (db, actor) => listCanvaDesigns(db, actor, { tab: tab.data })));
  });
  routes.post("/designs", requirePermission("marketing.write"), async (c) => {
    const input = await parseBody(c, canvaDesignInputSchema);
    return c.json(await record(c, (db, actor) => createCanvaDesign(db, actor, input)), 201);
  });
  routes.patch("/designs/:id", requirePermission("marketing.write"), async (c) => {
    const id = idParam(c, "Design");
    const patch = await parseBody(c, canvaDesignPatchSchema);
    return c.json(await record(c, (db, actor) => updateCanvaDesign(db, actor, id, patch)));
  });
  archiveRoutes(routes, record, {
    path: "/designs/:id",
    what: "Design",
    guard: requirePermission("marketing.write"),
    set: setCanvaDesignArchived,
  });

  // FLOW-790: the Events tab. ?past=true lists past events; status (several),
  // from, to and internal=shown|hidden|only narrow it.
  routes.get("/events", requirePermission("marketing.read"), async (c) => {
    const filter = marketingEventsFilterSchema.safeParse({
      past: queryParam(c, "past") === "true",
      statuses: queryList(c, "status", eventStatusSchema),
      from: queryParam(c, "from"),
      to: queryParam(c, "to"),
      internal: queryParam(c, "internal") ?? "shown",
    });
    if (!filter.success) throw new ApiError(400, "INVALID_REQUEST", "Check the filters.");
    return c.json({ rows: await record(c, (db, actor) => listMarketingEvents(db, actor, c.env ?? {}, filter.data)) });
  });

  // FLOW-792: the Orders tab.
  routes.get("/orders", requirePermission("marketing.read"), async (c) => {
    const pickupById = queryParam(c, "pickupBy");
    const eventId = queryParam(c, "eventId");
    if ((pickupById && !uuid.safeParse(pickupById).success) || (eventId && !uuid.safeParse(eventId).success)) return c.json([]);
    return c.json(await record(c, (db, actor) => listMarketingOrders(db, actor, {
      archived: queryParam(c, "archived") === "true",
      statuses: queryList(c, "status", marketingOrderStatusSchema),
      pickupById,
      eventId,
    })));
  });
  routes.get("/orders/:id", requirePermission("marketing.read"), async (c) => {
    const id = idParam(c, "Order");
    return c.json(await record(c, (db, actor) => getMarketingOrder(db, actor, id)));
  });
  routes.post("/orders", requirePermission("marketing.write"), async (c) => {
    const input = await parseBody(c, marketingOrderInputSchema);
    return c.json(await record(c, (db, actor) => createMarketingOrder(db, actor, input)), 201);
  });
  routes.put("/orders/:id", requirePermission("marketing.write"), async (c) => {
    const id = idParam(c, "Order");
    const input = await parseBody(c, marketingOrderInputSchema);
    return c.json(await record(c, (db, actor) => updateMarketingOrder(db, actor, id, input)));
  });
  // The status chip: marketing.write, or the person picking up marking it
  // Picked up (the record checks).
  routes.post("/orders/:id/status", requirePermission("marketing.read"), async (c) => {
    const id = idParam(c, "Order");
    const { status } = await parseBody(c, marketingOrderStatusChangeSchema);
    return c.json(await record(c, (db, actor) => changeMarketingOrderStatus(db, actor, id, status)));
  });
  archiveRoutes(routes, record, {
    path: "/orders/:id",
    what: "Order",
    guard: requirePermission("marketing.write"),
    set: setMarketingOrderArchived,
  });
  return routes;
}
