import { Hono } from "hono";
import { id } from "../../../shared/schema-primitives";
import { draftLinesInputSchema, newOrderListSchema, orderListInputSchema, orderListNotesSchema, orderListUpdateSchema, receiveInputSchema,
  recordOrderInputSchema, suggestedLinesInputSchema } from "../../../shared/order-lists";
import { requirePermission } from "../../auth";
import { ApiError, historyRoute, idParam, notFound, parseBody, recordRunner, sendLimited, type AppEnv, type RunWithDb } from "../../hono";
import { addToDraftOrderList, cancelOrder, cancelOrderList, createOrderList, getOrderList, listOrderLists, orderListHistory, receiveOrder,
  recordOrder, submitOrderList, suggestedOrderLines, suggestionsFor, updateOrderList, updateOrderListNotes } from "../../records/inventory/order-lists";

export function orderListRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const orderParam = (value: string) => {
    const result = id.safeParse(value);
    if (!result.success) throw notFound("Order");
    return result.data;
  };
  routes.get("/", requirePermission("order_lists.write"), async (c) => sendLimited(c, await record(c, (db, actor) => listOrderLists(db, actor))));
  routes.post("/", requirePermission("order_lists.write"), async (c) => {
    const input = await parseBody(c, newOrderListSchema);
    return c.json(await record(c, (db, actor) => createOrderList(db, actor, input)), 201);
  });
  // The Order tab's Add to order list: onto the newest draft list.
  routes.post("/draft/lines", requirePermission("order_lists.write"), async (c) => {
    const input = await parseBody(c, draftLinesInputSchema);
    return c.json(await record(c, (db, actor) => addToDraftOrderList(db, actor, input)));
  });
  // The order list page's Add items: the lines to add, unsaved.
  routes.post("/suggested-lines", requirePermission("order_lists.write"), async (c) => {
    const { itemIds, quantities } = await parseBody(c, suggestedLinesInputSchema);
    return c.json(await record(c, (db, actor) => suggestedOrderLines(db, actor, itemIds, quantities)));
  });
  // The order list page's Update Suggestions: what these dates need, unsaved.
  routes.get("/suggestions", requirePermission("order_lists.write"), async (c) => {
    const dates = orderListInputSchema.safeParse(c.req.query());
    if (!dates.success) throw new ApiError(400, "INVALID_REQUEST", dates.error.issues[0]?.message ?? "Pass from and to as dates.");
    return c.json(await record(c, (db, actor) => suggestionsFor(db, actor, dates.data.from, dates.data.to)));
  });
  historyRoute(routes, record, { path: "/:id", what: "Order list", guard: requirePermission("order_lists.write"), read: orderListHistory });
  routes.get("/:id", requirePermission("order_lists.write"), async (c) => c.json(await record(c, (db, actor) => getOrderList(db, actor, idParam(c, "Order list")))));
  routes.put("/:id", requirePermission("order_lists.write"), async (c) => {
    const change = await parseBody(c, orderListUpdateSchema);
    return c.json(await record(c, (db, actor) => updateOrderList(db, actor, idParam(c, "Order list"), change)));
  });
  // The list's notes, edited inline on the Purchasing tab.
  routes.patch("/:id", requirePermission("order_lists.write"), async (c) => {
    const { notes } = await parseBody(c, orderListNotesSchema);
    return c.json(await record(c, (db, actor) => updateOrderListNotes(db, actor, idParam(c, "Order list"), notes)));
  });
  routes.post("/:id/submit", requirePermission("order_lists.write"), async (c) => c.json(await record(c, (db, actor) => submitOrderList(db, actor, idParam(c, "Order list")))));
  // Ordering record: Admin records each vendor's portal order.
  routes.post("/:id/orders", requirePermission("order_lists.approve"), async (c) => {
    const input = await parseBody(c, recordOrderInputSchema);
    return c.json(await record(c, (db, actor) => recordOrder(db, actor, idParam(c, "Order list"), input)), 201);
  });
  routes.post("/:id/cancel", requirePermission("order_lists.approve"), async (c) =>
    c.json(await record(c, (db, actor) => cancelOrderList(db, actor, idParam(c, "Order list")))));
  routes.post("/:id/orders/:orderId/cancel", requirePermission("order_lists.approve"), async (c) =>
    c.json(await record(c, (db, actor) => cancelOrder(db, actor, idParam(c, "Order list"), orderParam(c.req.param("orderId"))))));
  // Receiving: whoever builds order lists receives deliveries.
  routes.post("/:id/orders/:orderId/receive", requirePermission("order_lists.write"), async (c) => {
    const input = await parseBody(c, receiveInputSchema);
    return c.json(await record(c, (db, actor) =>
      receiveOrder(db, actor, idParam(c, "Order list"), orderParam(c.req.param("orderId")), input)));
  });
  return routes;
}
