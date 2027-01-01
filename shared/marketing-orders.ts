import { z } from "zod";
import { id, localDate, text, timestamp } from "./schema-primitives";

// Marketing › Orders: a tracker for UPS orders (prints,
// signs, merch) typed by hand. No UPS API; the tracking number links to UPS
// tracking. Who picks an order up is told when it is ready
// (shared/notifications.ts pickup_ready).

export const marketingOrderStatuses = ["not_placed", "placed", "ready", "picked_up", "canceled"] as const;
export const marketingOrderStatusSchema = z.enum(marketingOrderStatuses);
export type MarketingOrderStatus = z.infer<typeof marketingOrderStatusSchema>;
export const marketingOrderStatusLabels: Record<MarketingOrderStatus, string> = {
  not_placed: "Not Placed",
  placed: "Placed",
  ready: "Ready for Pickup",
  picked_up: "Picked Up",
  canceled: "Canceled",
};
// Open orders list first; these two sink below them.
export const closedOrderStatuses: readonly MarketingOrderStatus[] = ["picked_up", "canceled"];
export const isOpenOrder = (status: MarketingOrderStatus) => !closedOrderStatuses.includes(status);

export const UPS_TRACKING = "https://www.ups.com/track?tracknum=";
export const trackingUrl = (trackingNumber: string) => {
  const number = trackingNumber.trim();
  return number ? `${UPS_TRACKING}${encodeURIComponent(number)}` : null;
};

// POST /api/marketing/orders and PUT /api/marketing/orders/<id>: the whole order.
export const marketingOrderInputSchema = z
  .object({
    title: text(200).min(1, "Say what was ordered."),
    placed: z.boolean().default(false),
    placedOn: localDate.nullable().default(null),
    orderedFrom: text(200).default(""),
    trackingNumber: text(60).default(""),
    status: marketingOrderStatusSchema.default("not_placed"),
    pickupById: id.nullable().default(null),
    pickupDate: localDate.nullable().default(null),
    eventId: id.nullable().default(null),
    costCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
    notes: text(5000).default(""),
  })
  .strict();
export type MarketingOrderInput = z.input<typeof marketingOrderInputSchema>;

// POST /api/marketing/orders/<id>/status: the status chip. marketing.write
// picks any; the person picking up may pick Picked up.
export const marketingOrderStatusChangeSchema = z.object({ status: marketingOrderStatusSchema }).strict();

export const marketingOrderSchema = z.object({
  id,
  title: z.string(),
  placed: z.boolean(),
  placedOn: z.string().nullable(),
  orderedFrom: z.string(),
  trackingNumber: z.string(),
  trackingUrl: z.string().nullable(),
  status: marketingOrderStatusSchema,
  pickupBy: z.object({ id, name: z.string() }).nullable(),
  pickupDate: z.string().nullable(),
  // Its name only for someone who may open the event, null for anyone else.
  event: z.object({ id, title: z.string().nullable() }).nullable(),
  costCents: z.number().int().nullable(),
  notes: z.string(),
  // What this viewer may do: edit everything (marketing.write), or only mark
  // it picked up (the person named as Pickup by).
  canEdit: z.boolean(),
  canMarkPickedUp: z.boolean(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type MarketingOrder = z.infer<typeof marketingOrderSchema>;

// GET /api/marketing/orders/open: the orders neither picked up nor canceled, for
// the Open Orders card. How many there are, and the few to pick up soonest.
export const OPEN_ORDERS_SHOWN = 5;
export const openOrdersSchema = z.object({ count: z.number().int().nonnegative(), orders: z.array(marketingOrderSchema) });
export type OpenOrders = z.infer<typeof openOrdersSchema>;
