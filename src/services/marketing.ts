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
import { LIST_PAGE } from "../../shared/list-pages";
import { marketingEventListSchema, marketingEventRowSchema } from "../../shared/marketing-events";
import {
  marketingOrderSchema,
  openOrdersSchema,
  type MarketingOrderInput,
  type MarketingOrderStatus,
} from "../../shared/marketing-orders";
import { at, query, request, requestPage } from "./core";

// A page of a list, in the largest portion the API gives (useWholeList).
const portion = (path: string, limit: number, cursor?: string) => `/api/marketing/${path}${query({ limit: String(limit), cursor })}`;

// Marketing's social links, Canva designs, events and orders.
export const marketingApi = {
  socials: () => request(socialLinksSchema, "/api/marketing/socials"),
  saveSocials: (input: SocialLinksInput) => request(socialLinksSchema, "/api/marketing/socials", "PUT", input),
  // `{ all: true }` lists every design (Marketing › Overview).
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
  // The Events tab: every coming event, and the past ones in portions.
  comingEvents: () => request(marketingEventListSchema, "/api/marketing/events"),
  pastEvents: (cursor?: string) => requestPage(marketingEventRowSchema, portion("events/past", LIST_PAGE.pastMarketingEvents, cursor)),
  // Orders.
  orders: (cursor?: string) => requestPage(marketingOrderSchema, portion("orders", LIST_PAGE.marketingOrders, cursor)),
  // How many orders are open, and the few to pick up soonest.
  openOrders: () => request(openOrdersSchema, "/api/marketing/orders/open"),
  order: (id: string) => request(marketingOrderSchema, at("marketing/orders", id)),
  createOrder: (input: MarketingOrderInput) => request(marketingOrderSchema, "/api/marketing/orders", "POST", input),
  updateOrder: (id: string, input: MarketingOrderInput) =>
    request(marketingOrderSchema, at("marketing/orders", id), "PUT", input),
  setOrderStatus: (id: string, status: MarketingOrderStatus) =>
    request(marketingOrderSchema, at("marketing/orders", id, "status"), "POST", { status }),
  setOrderArchived: (id: string, archived: boolean) =>
    request(marketingOrderSchema, at("marketing/orders", id, archived ? "archive" : "restore"), "POST", {}),
};
