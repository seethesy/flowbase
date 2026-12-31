import type { LucideIcon } from "lucide-react";
import type { InventoryItem } from "../../../shared/inventory";
import { unitLabel } from "../../../shared/units";
import { T } from "../../app/copy";
import { PhoneCard, type CardShows } from "../../components/shared";
import { RecordPhoto } from "../common/record-photo";
import { centsLabel, quantityLabel } from "./inventory-labels";
import { StockPill, stockState } from "./inventory-screen";

// The stock lists' rows on a phone. A press on a card opens the item; what the
// table edits in its cells is edited there.

// Inventory and Bar Inventory: the photo, the name with a pill once the item is
// below par or out, then the category, what is on hand, par and the location.
export function StockCard({ item, shows, category, onHand, location, icon }: {
  item: InventoryItem;
  shows: CardShows;
  category: string;
  // The id of the list's On Hand column.
  onHand: "quantity" | "onHand";
  location: string;
  icon: LucideIcon;
}) {
  const stock = stockState(item);
  const par = item.consumable?.parLevel ?? null;
  return (
    <PhoneCard picture={<RecordPhoto recordType="inventory_item" id={item.id} icon={icon} />}
      title={item.name} href={`/inventory/${item.id}`}
      badge={shows("stock") && (stock === "low" || stock === "out") && <StockPill state={stock} />}
      facts={[
        category,
        shows(onHand) && item.kind !== "service" && <T id="inventory-lists.phone-card.on-hand" values={{ quantity: quantityLabel(item.totalQuantity, item.unit) }}>{"On Hand: {quantity}"}</T>,
        shows("par") && par !== null && <T id="inventory-lists.phone-card.par" values={{ par }}>{"Par: {par}"}</T>,
        shows("storage") && location,
      ]} />
  );
}

// Kitchen › Ingredients: the name, the category, the recipe unit and, for people
// who see costs, the unit cost.
export function IngredientCard({ item, shows, category }: { item: InventoryItem; shows: CardShows; category: string }) {
  const { recipeUnit, unitCostCents, costHidden } = item.consumable ?? {};
  return (
    <PhoneCard title={item.name} href={`/inventory/${item.id}`}
      facts={[
        category,
        shows("recipeUnit") && <T id="inventory-lists.phone-card.unit" values={{ unit: unitLabel(recipeUnit ?? item.unit) }}>{"Unit: {unit}"}</T>,
        shows("cost") && !costHidden && unitCostCents != null && <T id="inventory-lists.phone-card.cost" values={{ cost: centsLabel(unitCostCents) }}>{"Cost: {cost}"}</T>,
      ]} />
  );
}
