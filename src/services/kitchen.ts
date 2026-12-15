import {
  kitchenEventMenuSchema,
  kitchenEventMenusSchema,
  kitchenLineResultSchema,
  kitchenOverviewSchema,
  type KitchenLineInput,
} from "../../shared/kitchen-overview";
import { at, request } from "./core";

// Kitchen › Overview: the next 14 days' events, and each
// event's kitchen menu page. updateLine changes a menu line's Who, Progress or
// Notes.
export const kitchenApi = {
  overview: () => request(kitchenOverviewSchema, "/api/kitchen/overview"),
  // Kitchen › Menus' Event menus.
  eventMenus: () => request(kitchenEventMenusSchema, "/api/kitchen/menus"),
  eventMenu: (eventId: string) => request(kitchenEventMenuSchema, at("kitchen/events", eventId)),
  updateLine: (lineId: string, input: KitchenLineInput) =>
    request(kitchenLineResultSchema, at("kitchen/lines", lineId), "PATCH", input),
};
