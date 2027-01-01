import { expect, it } from "vitest";
import { applyReceipt, estimatedTotalCents, isDeletableList, lineReason, listDates, listStatusFromOrders, listVendors, mergeOrderLines,
  orderListName, orderListNotesSchema, orderListStatuses, orderListUpdateSchema, outstanding, recordOrderInputSchema,
  quantityNeeded, suggestedChanges, suggestOrderLines, type OrderLine } from "../../shared/order-lists";
import { chosenQuantities, suggestedQuantity } from "../../src/features/inventory/order-quantities";
import { orderListCsv } from "../../src/features/inventory/order-list-export";
import { consumable } from "../e2e/fixtures";

it("rounds a ten bottle shortage up to one twelve-bottle case", () => {
  const lines = suggestOrderLines([{
    itemId: "00000000-0000-4000-8000-000000000001", itemName: "Wine",
    unit: "each", purchaseUnit: "case", packCount: 12, eachSize: null,
    vendorId: null, vendorName: "Wine supplier", orderingInstructions: "Order by phone",
    onHand: 20, parLevel: null,
    shortages: [{ eventId: "00000000-0000-4000-8000-000000000002", eventTitle: "Gala",
      quantity: 10, orderBy: "2026-11-02" }],
  }]);
  expect(lines).toMatchObject([{ quantity: 1, purchaseUnit: "case", shortage: 10,
    orderBy: "2026-11-02", eventTitles: ["Gala"] }]);
});

it("uses the larger of par gap and event shortage, without double ordering", () => {
  const lines = suggestOrderLines([{
    itemId: "00000000-0000-4000-8000-000000000001", itemName: "Napkins",
    unit: "each", purchaseUnit: "dozen", packCount: null, eachSize: null,
    vendorId: null, vendorName: "", orderingInstructions: "", onHand: 2, parLevel: 20,
    shortages: [{ eventId: "00000000-0000-4000-8000-000000000002", eventTitle: "Gala",
      quantity: 10, orderBy: null }],
  }]);
  expect(lines[0]).toMatchObject({ quantity: 2, shortage: 18 });
});

// The Order tab reorders items at par too.
it("orders one purchase unit of an item exactly at par only from the Order tab", () => {
  const atPar = {
    itemId: "00000000-0000-4000-8000-000000000001", itemName: "Napkins",
    unit: "each" as const, purchaseUnit: "dozen" as const, packCount: null, eachSize: null,
    vendorId: null, vendorName: "", orderingInstructions: "", onHand: 20, parLevel: 20, shortages: [],
  };
  expect(suggestOrderLines([atPar])).toEqual([]);
  expect(suggestOrderLines([atPar], { atPar: true })).toMatchObject([{ quantity: 1, purchaseUnit: "dozen", shortage: 0 }]);
  expect(suggestOrderLines([{ ...atPar, onHand: 21 }], { atPar: true })).toEqual([]);
  expect(suggestOrderLines([{ ...atPar, onHand: 0, parLevel: 0 }], { atPar: true })).toEqual([]);
});

// All Items orders what nobody is short of.
it("orders an item above par only in the quantity given for it, and marks the line as added by hand", () => {
  const above = {
    itemId: "00000000-0000-4000-8000-000000000001", itemName: "Foil", unit: "each" as const,
    purchaseUnit: "case" as const, packCount: 12, eachSize: null, vendorId: null, vendorName: "", orderingInstructions: "",
    onHand: 30, parLevel: 20, shortages: [],
  };
  const below = { ...above, itemId: "00000000-0000-4000-8000-000000000002", onHand: 0 };
  const quantities = { [above.itemId]: 5 };
  expect(suggestOrderLines([above, below], { atPar: true, quantities })).toMatchObject([
    { itemId: above.itemId, quantity: 5, purchaseUnit: "case", shortage: 0, byHand: true },
    { itemId: below.itemId, quantity: 2, shortage: 20 },
  ]);
  expect(suggestOrderLines([{ ...above, parLevel: null }], { quantities })).toMatchObject([{ quantity: 5, byHand: true }]);
  // A quantity given for an item below par replaces what it needs; par is still why it is there.
  const [typed] = suggestOrderLines([below], { atPar: true, quantities: { [below.itemId]: 7 } });
  expect(typed.quantity).toBe(7);
  expect(typed.byHand).toBeUndefined();
});
it("says why each line is on the list, on the page and in the spreadsheet", () => {
  const line = (itemName: string, more: Partial<OrderLine>): OrderLine => ({ itemId: "00000000-0000-4000-8000-000000000001", itemName,
    vendorId: null, vendorName: "Synthetic Farms", orderingInstructions: "", quantity: 1, purchaseUnit: "case", shortage: 0,
    orderBy: null, eventIds: [], eventTitles: [], note: "", ...more });
  const lines = [line("Foil", { byHand: true, quantity: 5 }), line("Napkins", {}),
    line("Wine", { eventTitles: ["Gala", "Lunch"], orderBy: "2026-11-02", vendorName: "Synthetic Cellar", note: "Chilled" })];
  expect(lines.map(lineReason)).toEqual(["hand", "par", "events"]);
  expect(orderListCsv({ lines }).split("\r\n")).toEqual([
    "Vendor,Item,Purchase Qty,Unit,Order By,Events,Note",
    'Synthetic Cellar,Wine,1,case,"Nov 2, 2026","Gala, Lunch",Chilled',
    "Synthetic Farms,Foil,5,case,,Added by Hand,",
    "Synthetic Farms,Napkins,1,case,,Par Level,",
    "",
  ]);
});
it("names the items that need a quantity", () => {
  expect(quantityNeeded(["Foil"])).toBe("Enter a quantity above zero for Foil. Only items at or below par start with one.");
  expect(quantityNeeded(["Foil", "Cups"])).toMatch(/^Enter a quantity above zero for Foil and Cups\./);
  expect(quantityNeeded(["Foil", "Cups", "Straws", "Lids", "Trays"])).toMatch(/for Foil, Cups, Straws and 2 more\./);
});
it("sends typed quantities, leaves untouched low items to the server and holds back the rest", () => {
  const low = { ...consumable("Napkins", { subtype: "supply", onHand: 2, details: { parLevel: 10 } }), belowPar: true };
  const high = { ...consumable("Foil", { subtype: "supply", onHand: 50, details: { parLevel: 10 } }), belowPar: false };
  expect([low, high].map(suggestedQuantity)).toEqual(["8", ""]);
  expect(chosenQuantities([low, high], {})).toEqual({ quantities: {}, missing: [high] });
  expect(chosenQuantities([low, high], { [high.id]: "2.5" })).toEqual({ quantities: { [high.id]: 2.5 }, missing: [] });
  expect(chosenQuantities([low, high], { [low.id]: "", [high.id]: "0" })).toEqual({ quantities: {}, missing: [low, high] });
});

// Ordering record and receiving.
const wine = "00000000-0000-4000-8000-000000000001";
const glasses = "00000000-0000-4000-8000-000000000003";
const orderLine = (itemId: string, ordered: number, received = 0) => ({ itemId, itemName: "Item",
  purchaseUnit: "case", approvedQuantity: ordered, ordered, received, note: "" });

it("requires the portal order number and expected delivery date to record an order", () => {
  const base = { vendorName: "Wine vendor", portalOrderNumber: "PO-1", orderedOn: "2026-11-03",
    expectedDelivery: "2026-11-06" };
  expect(recordOrderInputSchema.safeParse(base).success).toBe(true);
  expect(recordOrderInputSchema.safeParse({ ...base, portalOrderNumber: "  " }).success).toBe(false);
  expect(recordOrderInputSchema.safeParse({ ...base, expectedDelivery: undefined }).success).toBe(false);
  expect(recordOrderInputSchema.safeParse({ ...base, expectedDelivery: "2026-11-01" }).success).toBe(false);
});

it("moves a list through ordered, partially received and received as its vendor orders do", () => {
  const vendors = ["Produce", "Wine vendor"];
  expect(listStatusFromOrders(vendors, [])).toBe("approved");
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "ordered" }])).toBe("ordered");
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "partially_received" },
    { vendorName: "Produce", status: "ordered" }])).toBe("partially_received");
  // One vendor received while another isn't ordered yet: not received.
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "received" }])).toBe("partially_received");
  // A vendor's cancelled order is that vendor's part done.
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "received" },
    { vendorName: "Produce", status: "cancelled" }])).toBe("received");
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "received" },
    { vendorName: "Produce", status: "cancelled" }, { vendorName: "Produce", status: "ordered" }])).toBe("partially_received");
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "cancelled" },
    { vendorName: "Produce", status: "cancelled" }])).toBe("cancelled");
  expect(listStatusFromOrders(vendors, [{ vendorName: "Wine vendor", status: "cancelled" }])).toBe("approved");
  expect(listVendors([{ vendorName: "B", quantity: 1 }, { vendorName: "A", quantity: 2 },
    { vendorName: "C", quantity: 0 }])).toEqual(["A", "B"]);
});

it("receiving 2 of 3 cases leaves the order partially received with 1 case to come", () => {
  const first = applyReceipt([orderLine(wine, 3), orderLine(glasses, 1)],
    [{ itemId: wine, quantity: 2, note: "1 case short" }, { itemId: glasses, quantity: 1, note: "" }], false);
  expect(first.status).toBe("partially_received");
  expect(first.lines[0]).toMatchObject({ received: 2, note: "1 case short" });
  expect(outstanding(first.lines[0])).toBe(1);
  expect(outstanding(first.lines[1])).toBe(0);
  const second = applyReceipt(first.lines, [{ itemId: wine, quantity: 1, note: "Arrived Friday" }], false);
  expect(second.status).toBe("received");
  expect(second.lines[0]).toMatchObject({ received: 3, note: "1 case short\nArrived Friday" });
});

it("closes a short order when nothing more is coming, and never counts over-delivery as still owed", () => {
  const closed = applyReceipt([orderLine(wine, 3)], [{ itemId: wine, quantity: 2, note: "Back-ordered" }], true);
  expect(closed.status).toBe("received");
  expect(outstanding(closed.lines[0])).toBe(1);
  expect(outstanding(orderLine(wine, 3, 4))).toBe(0);
  expect(applyReceipt([orderLine(wine, 0.5)], [{ itemId: wine, quantity: 0.25, note: "" }], false).lines[0].received)
    .toBe(0.25);
});

// The Purchasing tab's Est. total, notes and which lists can be deleted.
it("sums quantity × unit cost per line, skipping lines without a cost", () => {
  const a = "00000000-0000-4000-8000-0000000000a1";
  const b = "00000000-0000-4000-8000-0000000000b1";
  const costs = new Map<string, number | null>([[a, 1250], [b, null]]);
  expect(estimatedTotalCents([{ itemId: a, quantity: 3 }, { itemId: b, quantity: 5 }], costs)).toBe(3750);
  expect(estimatedTotalCents([{ itemId: a, quantity: 0.5 }], new Map([[a, 333]]))).toBe(167);
  expect(estimatedTotalCents([{ itemId: b, quantity: 2 }], costs)).toBeNull();
  expect(estimatedTotalCents([], costs)).toBeNull();
});

it("lets only Draft, Rejected and Cancelled lists be deleted", () => {
  expect(orderListStatuses.filter(isDeletableList)).toEqual(["draft", "rejected", "cancelled"]);
});

it("trims a list's notes and caps them at 2000 characters", () => {
  expect(orderListNotesSchema.parse({ notes: "  Back door  " }).notes).toBe("Back door");
  expect(orderListNotesSchema.safeParse({ notes: "x".repeat(2001) }).success).toBe(false);
});

// Add items, on the server's draft list and in the page's unsaved Edit.
it("adds lines after the list's own, replacing an item's line already there", () => {
  const line = (itemId: string, quantity: number) => ({ itemId, quantity });
  expect(mergeOrderLines([line("wine", 1), line("napkins", 3)], [line("wine", 2), line("limes", 4)]))
    .toEqual([line("napkins", 3), line("wine", 2), line("limes", 4)]);
  expect(mergeOrderLines([line("wine", 1)], [])).toEqual([line("wine", 1)]);
});

it("names a list by its title, and by its dates when it has none", () => {
  const dates = { from: "2026-12-30", to: "2027-01-13" };
  expect(listDates(dates)).toBe("Dec 30 – Jan 13");
  expect(listDates({ from: "2026-12-30", to: "2026-12-30" })).toBe("Dec 30");
  expect(orderListName({ ...dates, title: "" })).toBe("Order List Dec 30 – Jan 13");
  expect(orderListName({ ...dates, title: "" }, { dated: true })).toBe("Order List Dec 30 – Jan 13");
  expect(orderListName({ ...dates, title: "Holiday Restock" })).toBe("Holiday Restock");
  expect(orderListName({ ...dates, title: "Holiday Restock" }, { dated: true })).toBe("Holiday Restock (Dec 30 – Jan 13)");
});

it("takes a list's title and dates without its lines, trimming the title and capping it at 200 characters", () => {
  expect(orderListUpdateSchema.parse({ title: "  Holiday Restock  " })).toEqual({ title: "Holiday Restock" });
  expect(orderListUpdateSchema.parse({ from: "2026-12-30" })).toEqual({ from: "2026-12-30" });
  expect(orderListUpdateSchema.safeParse({ title: "x".repeat(201) }).success).toBe(false);
  expect(orderListUpdateSchema.safeParse({ to: "soon" }).success).toBe(false);
});

// Update Suggestions.
it("says what new dates add to a list and change on it, leaving lines added by hand and unneeded ones alone", () => {
  const line = (itemId: string, quantity: number, more: Partial<OrderLine> = {}): OrderLine => ({ itemId, itemName: itemId, vendorId: null,
    vendorName: "Test vendor", orderingInstructions: "", quantity, purchaseUnit: "case", shortage: 0, orderBy: null, eventIds: [], eventTitles: [], note: "", ...more });
  const onList = [line("wine", 1, { vendorName: "Another vendor", note: "Chilled" }), line("foil", 5, { byHand: true }),
    line("limes", 2), line("mint", 3), line("ice", 4)];
  const event = { eventIds: ["00000000-0000-4000-8000-000000000001"], eventTitles: ["Gala"], orderBy: "2026-12-28", shortage: 30 };
  const needed = [line("wine", 3, event), line("foil", 1), line("limes", 2), line("ice", 0, { orderBy: "2026-12-29" }), line("napkins", 2)];
  expect(suggestedChanges(onList, needed)).toEqual([
    // A changed line keeps the vendor and the note it has on the list.
    { was: 1, line: { ...onList[0], quantity: 3, ...event } },
    // No quantity could be worked out, so the list's own stays.
    { was: 4, line: { ...onList[4], orderBy: "2026-12-29" } },
    { was: null, line: needed[4] },
  ]);
  expect(suggestedChanges(onList, [])).toEqual([]);
});
