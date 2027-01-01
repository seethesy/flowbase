import type { InventoryItem } from "../../../shared/inventory";
import { suggestOrderLines, type OrderQuantities } from "../../../shared/order-lists";

// How many purchase units to order of each item in an order table, as typed.

// What gets an item at or below par back to par, as the server works it out;
// nothing for any other item, or when its units can't be converted.
export function suggestedQuantity(item: InventoryItem): string {
  const { consumable } = item;
  if (!consumable) return "";
  const [line] = suggestOrderLines([{
    itemId: item.id, itemName: item.name, unit: item.unit,
    purchaseUnit: consumable.purchaseUnit, packCount: consumable.packCount, eachSize: consumable.eachSize,
    vendorId: null, vendorName: "", orderingInstructions: "",
    onHand: item.totalQuantity, parLevel: consumable.parLevel, shortages: [],
  }], { atPar: true });
  return line?.quantity ? String(line.quantity) : "";
}

export type TypedQuantities = Readonly<Record<string, string>>;

// The quantities to send for these items, and those still without one. An item
// at or below par that nobody typed over is left to the server, which works out
// what it needs from the stock at that moment.
export function chosenQuantities(items: readonly InventoryItem[], typed: TypedQuantities) {
  const quantities: OrderQuantities = {};
  const missing: InventoryItem[] = [];
  for (const item of items) {
    const text = typed[item.id];
    if (text === undefined && item.belowPar) continue;
    const quantity = Number(text?.trim() || 0);
    if (quantity > 0 && Number.isFinite(quantity)) quantities[item.id] = quantity;
    else missing.push(item);
  }
  return { quantities, missing };
}
