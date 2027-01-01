import { historyEntrySchema } from "../../shared/audit";
import { orderLineSchema, orderListSchema, type OrderListUpdate, type OrderQuantities, type ReceiveInput, type RecordOrderInput } from "../../shared/order-lists";
import { query, request, requestLimited, requestPage } from "./core";

export const orderListsApi = {
  list: () => requestLimited(orderListSchema, "/api/order-lists"),
  get: (id: string) => request(orderListSchema, `/api/order-lists/${id}`),
  // `empty` starts the list with no lines, for Add Items to fill.
  create: (from: string, to: string, empty = false) => request(orderListSchema, "/api/order-lists", "POST", { from, to, empty }),
  // Only what changed: new lines send an approved list back to draft.
  update: (id: string, change: OrderListUpdate) => request(orderListSchema, `/api/order-lists/${id}`, "PUT", change),
  // What these dates need, unsaved (Update Suggestions).
  suggestions: (from: string, to: string) => request(orderLineSchema.array(), `/api/order-lists/suggestions${query({ from, to })}`),
  history: (id: string, cursor?: string) => requestPage(historyEntrySchema, `/api/order-lists/${id}/history${query({ cursor })}`),
  setNotes: (id: string, notes: string) => request(orderListSchema, `/api/order-lists/${id}`, "PATCH", { notes }),
  // The Order tab's Add to order list: onto the newest draft list.
  addToDraft: (itemIds: string[], quantities: OrderQuantities) =>
    request(orderListSchema, "/api/order-lists/draft/lines", "POST", { itemIds, quantities }),
  // An order list's Add items in Edit: the lines to add, unsaved.
  suggestedLines: (itemIds: string[], quantities: OrderQuantities) =>
    request(orderLineSchema.array(), "/api/order-lists/suggested-lines", "POST", { itemIds, quantities }),
  submit: (id: string) => request(orderListSchema, `/api/order-lists/${id}/submit`, "POST", {}),
  // Ordering record and receiving.
  recordOrder: (id: string, input: RecordOrderInput) =>
    request(orderListSchema, `/api/order-lists/${id}/orders`, "POST", input),
  cancel: (id: string) => request(orderListSchema, `/api/order-lists/${id}/cancel`, "POST", {}),
  cancelOrder: (id: string, orderId: string) =>
    request(orderListSchema, `/api/order-lists/${id}/orders/${orderId}/cancel`, "POST", {}),
  receive: (id: string, orderId: string, input: ReceiveInput) =>
    request(orderListSchema, `/api/order-lists/${id}/orders/${orderId}/receive`, "POST", input),
};
