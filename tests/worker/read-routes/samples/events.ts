import type { StoredEventDrinks } from "../../../../shared/drinks";
import type { RentalRequestSettings } from "../../../../shared/rental-requests";
import { list, madeUpId, type Samples } from "../stand-in-db";

export default {
  values: {
    "events.rental_requests": (_, rows): RentalRequestSettings[] => list(rows, (n) => ({ vendorId: madeUpId(n), status: "draft", method: "delivery", details: "" })),
    "event_drinks.value": (_, rows): StoredEventDrinks => ({
      packages: list(rows, (n) => ({ packageId: madeUpId(n), quantities: {}, removed: [] })),
      extras: list(rows, (n) => ({ itemId: madeUpId(n), quantity: 1 })),
      custom: list(rows, (n) => ({ id: madeUpId(n), name: `Bar ${n}`, type: "non_alcoholic" as const, pricing: { mode: "per_guest" as const, priceCents: 100 }, lines: [] })),
    }),
    "event_closeouts.sub_rentals": (_, rows) => list(rows, (n) => ({ vendorId: madeUpId(n), notes: "" })),
  },
  routes: {
    "/api/events": { queries: ["", "order=coming&search=gala", `id=${madeUpId(0)}&id=${madeUpId(1)}&limit=2`] },
    "/api/calendar": { queries: ["from=2026-06-01&to=2026-07-01"] },
  },
} satisfies Samples;
