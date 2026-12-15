import { z } from "zod";
import {
  canvaDesignListSchema,
  canvaDesignSchema,
  socialLinksSchema,
  type CanvaDesignInput,
  type CanvaDesignPatch,
  type DesignTab,
  type SocialLinksInput,
} from "../../shared/marketing";
import { marketingEventListSchema, type MarketingEventsFilter } from "../../shared/marketing-events";
import {
  marketingOrderSchema,
  type MarketingOrderInput,
  type MarketingOrderStatus,
} from "../../shared/marketing-orders";
import { at, query, request } from "./core";

// Marketing's social links (FLOW-780) and Canva designs (FLOW-781).
export const marketingApi = {
  socials: () => request(socialLinksSchema, "/api/marketing/socials"),
  saveSocials: (input: SocialLinksInput) => request(socialLinksSchema, "/api/marketing/socials", "PUT", input),
  // FLOW-853: `{ all: true }` lists every design (Marketing › Overview).
  designs: (filter: { tab: DesignTab } | { eventId: string } | { all: true }) =>
    request(
      canvaDesignListSchema,
      `/api/marketing/designs?${"all" in filter ? "all=true" : "tab" in filter ? `tab=${filter.tab}` : `eventId=${encodeURIComponent(filter.eventId)}`}`,
    ),
  createDesign: (input: CanvaDesignInput) => request(canvaDesignSchema, "/api/marketing/designs", "POST", input),
  updateDesign: (id: string, patch: CanvaDesignPatch) =>
    request(canvaDesignSchema, `/api/marketing/designs/${encodeURIComponent(id)}`, "PATCH", patch),
  removeDesign: (id: string) =>
    request(z.object({ id: z.string() }), `/api/marketing/designs/${encodeURIComponent(id)}/archive`, "POST"),
  restoreDesign: (id: string) =>
    request(z.object({ id: z.string() }), `/api/marketing/designs/${encodeURIComponent(id)}/restore`, "POST"),
  // FLOW-790: the Events tab, every flagged event at once (no paging).
  events: (filter: MarketingEventsFilter = {}) =>
    request(
      marketingEventListSchema,
      `/api/marketing/events${query({
        past: filter.past,
        status: filter.statuses,
        from: filter.from,
        to: filter.to,
        internal: filter.internal,
      })}`,
    ),
  // FLOW-792: Orders.
  orders: (filter: { archived?: boolean; statuses?: MarketingOrderStatus[]; pickupById?: string; eventId?: string } = {}) =>
    request(
      marketingOrderSchema.array(),
      `/api/marketing/orders${query({
        archived: filter.archived,
        status: filter.statuses,
        pickupBy: filter.pickupById,
        eventId: filter.eventId,
      })}`,
    ),
  order: (id: string) => request(marketingOrderSchema, at("marketing/orders", id)),
  createOrder: (input: MarketingOrderInput) => request(marketingOrderSchema, "/api/marketing/orders", "POST", input),
  updateOrder: (id: string, input: MarketingOrderInput) =>
    request(marketingOrderSchema, at("marketing/orders", id), "PUT", input),
  setOrderStatus: (id: string, status: MarketingOrderStatus) =>
    request(marketingOrderSchema, at("marketing/orders", id, "status"), "POST", { status }),
  setOrderArchived: (id: string, archived: boolean) =>
    request(marketingOrderSchema, at("marketing/orders", id, archived ? "archive" : "restore"), "POST", {}),
};
