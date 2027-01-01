import type { DrinkPackageLines } from "../../../../shared/drinks";
import type { OrderLine, VendorOrderLine, VendorOrderReceipt } from "../../../../shared/order-lists";
import type { VendorHandle } from "../../../../shared/vendors";
import { list, madeUpId, type Samples } from "../stand-in-db";

export default {
  values: {
    "vendors.handles": (_, rows): VendorHandle[] => list(rows, (n) => ({ platform: "website", handle: `https://example.test/${n}` })),
    // The first item is made of all the others.
    "inventory_rental_details.components": (index, rows) => index ? [] : list(rows - 1, (n) => ({ itemId: madeUpId(n + 1), quantity: 1 })),
    "inventory_service_details.includes": (index, rows) => index ? [] : list(rows - 1, (n) => ({ itemId: madeUpId(n + 1), quantity: 1, basis: "per_event" })),
    "inventory_service_details.addons": (_, rows) => list(rows, (n) => ({ name: `Add-on ${n}`, priceCents: 100 })),
    "order_lists.lines": (_, rows): OrderLine[] => list(rows, (n) => ({
      itemId: madeUpId(n), itemName: `Item ${n}`, vendorId: madeUpId(n), vendorName: `Vendor ${n}`, orderingInstructions: "", quantity: 2,
      purchaseUnit: "each", shortage: 1, orderBy: null, eventIds: [madeUpId(n)], eventTitles: [`Event ${n}`], note: "",
    })),
    "vendor_orders.lines": (_, rows): VendorOrderLine[] => list(rows, (n) => ({
      itemId: madeUpId(n), itemName: `Item ${n}`, purchaseUnit: "each", approvedQuantity: 2, ordered: 2, received: 0, note: "",
    })),
    "vendor_orders.receipts": (_, rows): VendorOrderReceipt[] => list(rows, (n) => ({
      at: "2026-06-01T12:00:00.000Z", by: madeUpId(n), lines: [{ itemId: madeUpId(n), quantity: 1, unitCostCents: 100, note: "" }],
    })),
    "drink_packages.pricing": () => ({ mode: "per_guest", priceCents: 500 }),
    "drink_packages.lines": (_, rows): DrinkPackageLines => list(rows, (n) => ({ itemId: madeUpId(n), amount: { type: "per_guest", value: 1 }, backups: [] })),
    "drink_packages.menu_items": (_, rows) => list(rows, madeUpId),
    "food_packages.menu_items": (_, rows) => list(rows, madeUpId),
  },
  routes: {
    "/api/inventory/items/:id/availability": { queries: ["from=2026-06-01&to=2026-06-02"] },
    "/api/inventory/items/:id/allocations": { values: { "all_inventory_items.kind": () => "consumable" } },
    "/api/order-lists/suggestions": { queries: ["from=2026-06-01&to=2026-06-02"] },
  },
} satisfies Samples;
