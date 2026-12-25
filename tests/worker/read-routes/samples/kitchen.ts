import type { AssociatedItem } from "../../../../shared/associated-items";
import { list, type Samples } from "../stand-in-db";

export default {
  values: {
    "associated_items.items": (_, rows): AssociatedItem[] => list(rows, (n) => ({
      item: `Item ${n}`, subitem: null, quantity: 1, basis: "event", perGuests: null, countOnce: true, buffer: { mode: "default" },
    })),
  },
  routes: {
    "/api/recipes/:id/scale": { queries: ["servings=10"] },
  },
} satisfies Samples;
