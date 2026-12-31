import { Hono } from "hono";
import { invoiceSendSchema } from "../../../shared/invoice-email";
import { invoiceEditSchema } from "../../../shared/invoices";
import { requirePermission } from "../../auth";
import { historyRoute, idParam, pageRequest, queryParam, parseBody, recordRunner, sendPage, type AppEnv, type RunWithDb } from "../../hono";
import { invoiceSendPreview, sendInvoice } from "../../records/sales/invoice-delivery";
import { editInvoice, getInvoice, invoiceHistory, listInvoices, listInvoicesPage } from "../../records/sales/invoices";
export function invoiceRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // A page of the list. One event's (?eventId=<id>) come whole unless a page is
  // asked for.
  routes.get("/", requirePermission("payments.record"), async (c) => {
    const eventId = queryParam(c, "eventId");
    if (eventId !== undefined && queryParam(c, "cursor") === undefined && queryParam(c, "limit") === undefined)
      return c.json(await record(c, (db, actor) => listInvoices(db, actor, eventId)));
    const page = pageRequest(c);
    return sendPage(c, await record(c, (db, actor) => listInvoicesPage(db, actor, eventId, page)));
  });
  routes.get("/:id", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Invoice");
    return c.json(await record(c, (db, actor) => getInvoice(db, actor, id)));
  });
  historyRoute(routes, record, { path: "/:id", what: "Invoice", guard: requirePermission("payments.record"), read: invoiceHistory });
  routes.put("/:id", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Invoice");
    const input = await parseBody(c, invoiceEditSchema);
    return c.json(await record(c, (db, actor) => editInvoice(db, actor, id, input)));
  });
  // The Send dialog: what would go out and to whom, then the send itself.
  routes.get("/:id/send", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Invoice");
    return c.json(await record(c, (db, actor) => invoiceSendPreview(db, actor, c.env ?? {}, id)));
  });
  routes.post("/:id/send", requirePermission("payments.record"), async (c) => {
    const id = idParam(c, "Invoice");
    const input = await parseBody(c, invoiceSendSchema);
    return c.json(await record(c, (db, actor) => sendInvoice(db, actor, c.env ?? {}, id, input)));
  });
  return routes;
}
