import { vendorPriceItemSchema, vendorPricesSchema } from "../../shared/vendor-prices";
import { query, request } from "./core";

// Analytics › Operations' Vendor Price History.
export const vendorPricesApi = {
  items: () => request(vendorPriceItemSchema.array(), "/api/analytics/vendor-prices/items"),
  get: (item: string) => request(vendorPricesSchema, `/api/analytics/vendor-prices${query({ item })}`),
};
