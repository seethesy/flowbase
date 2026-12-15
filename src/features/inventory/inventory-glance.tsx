import type { InventoryItem } from "../../../shared/inventory";
import { businessToday, formatBusinessDate } from "../../../shared/time";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { AtAGlance } from "../../app/live-edit/glance";
import { LabelT, Plural, T, joined } from "../../app/copy";
import { planningApi } from "../../services/planning";
import { centsLabel, kindLabels, quantityLabel, subtypeLabel } from "./inventory-labels";

// The last day of a New York month, "2026-12-31" for "2026-12-07".
export const monthEnd = (day: string) => {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

// The item page's At a glance: the facts its header badges used to
// carry. On hand, then a rental's Free this month (the busiest day's free
// count, from today to the month's end), Out on events (held today), Rental
// price and Replacement, and the item's Type. A fact the item doesn't have
// (a consumable's rental price) leaves its tile out.
export function ItemGlance({ item }: { item: InventoryItem }) {
  const { actor } = usePermissions();
  const today = businessToday();
  const end = monthEnd(today);
  const rental = item.kind === "rental";
  // Keyed as the Availability card keys its range, so the two share a load.
  const month = useResource(["inventory-availability", item.id, today, end], () => planningApi.availability(item.id, today, end), { enabled: rental });
  const now = useResource(["inventory-availability", item.id, today, today], () => planningApi.availability(item.id, today, today), { enabled: rental });
  const costs = Boolean(actor && canSeeRentalCosts(actor));
  const free = month.data;
  const held = now.data;
  return <AtAGlance source="inventory" row={item as unknown as Record<string, unknown>} values={{
    totalQuantity: item.kind === "service" ? null : quantityLabel(item.totalQuantity, item.unit),
    freeThisMonth: !rental ? null : free ? (free.onRequest ? <T id="inventory-glance.on-request">On request</T> : quantityLabel(free.available ?? 0, item.unit)) : "—",
    outOnEvents: !rental ? null : held ? (held.onRequest ? "—" : quantityLabel(Math.max(0, held.owned - (held.available ?? held.owned)), item.unit)) : "—",
    rentalPrice: item.rental ? centsLabel(item.rental.priceCents) : null,
    replacementCost: item.rental && costs ? centsLabel(item.rental.replacementCostCents ?? null) : null,
    // Every Master item reads "Rental".
    itemType: item.list === "master"
      ? <T id="inventory-detail.inventory-detail.rental">Rental</T>
      : joined([<LabelT key="kind" id="labels.item-kind" value={item.kind}>{kindLabels[item.kind]}</LabelT>, subtypeLabel(item.subtype)]),
  }} sublines={{
    totalQuantity: item.list !== "bar" && item.stock.length > 0 && <Plural id="inventory-glance.locations" count={item.stock.length} one="{count} location" other="{count} locations" />,
    freeThisMonth: rental && free && !free.onRequest && <T id="inventory-glance.lowest-through" values={{ date: formatBusinessDate(end) }}>{"lowest through {date}"}</T>,
    rentalPrice: item.rental && costs && item.rental.internalCostCents != null && <T id="inventory-glance.internal-cost" values={{ cost: centsLabel(item.rental.internalCostCents) }}>{"Internal cost {cost}"}</T>,
    itemType: item.code && <span className="sku">{item.code}</span>,
  }} />;
}
