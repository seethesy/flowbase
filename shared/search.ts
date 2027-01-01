import { z } from "zod";

// Global search: one search box over every record type the caller may
// see. Vendors, recipes and order lists are included.
export const searchResultTypes = [
  "client",
  "lead",
  "event",
  "venue",
  "item",
  "vendor",
  "recipe",
  "order_list",
] as const;
export type SearchResultType = (typeof searchResultTypes)[number];
export const searchResultTypeLabels: Record<SearchResultType, string> = {
  client: "Client",
  lead: "Lead",
  event: "Event",
  venue: "Venue",
  item: "Inventory Item",
  vendor: "Vendor",
  recipe: "Recipe",
  order_list: "Order List",
};

// Shorter queries match too much to be useful.
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;

export const searchResultSchema = z.object({
  type: z.enum(searchResultTypes),
  id: z.string().uuid(),
  title: z.string(),
  subtitle: z.string(),
  // The app route that opens the record.
  path: z.string(),
  score: z.number(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

// A lead's result opens what `leadPath` picks: its event, once it has one.
export const searchResultPath = (type: SearchResultType, id: string) =>
  `/${{ client: "clients", lead: "leads", event: "events", venue: "venues", item: "inventory", vendor: "vendors", recipe: "recipes", order_list: "inventory/orders" }[type]}/${id}`;
