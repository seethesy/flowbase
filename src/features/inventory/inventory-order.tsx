import { ClipboardPlus, PackageCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { ColumnDef } from "../../components/shared/table-features";
import type { InventoryItem, InventoryList } from "../../../shared/inventory";
import { quantityNeeded, type OrderLine } from "../../../shared/order-lists";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Allowed, usePermissions } from "../../app/permissions";
import { usePagedList, usePagedSearch } from "../../app/paging";
import { T, useCopy } from "../../app/copy";
import { Button, DataTable, EmptyState, LoadingSkeleton, ErrorText, RecordBubble, SelectionAction } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { inventoryApi } from "../../services/core";
import { queryClient } from "../../app/queryClient";
import { orderListsApi } from "../../services/order-lists";
import { ChangeLocation } from "./inventory-bulk";
import { centsLabel, purchaseLabel, quantityLabel } from "./inventory-labels";
import { InventoryHeading, OrderTabs } from "./inventory-screen";
import { chosenQuantities, suggestedQuantity, type TypedQuantities } from "./order-quantities";
import { NewOrderListButton, OrderListsTable } from "./purchasing";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import "./inventory-order.css";

// What an item needs to get back to par, in its own unit.
const needed = (item: InventoryItem) =>
  Math.max((item.consumable?.parLevel ?? 0) - item.totalQuantity, 0);
const estimatedCents = (item: InventoryItem) => {
  const cost = item.consumable?.unitCostCents;
  return cost === null || cost === undefined || !item.belowPar ? null : Math.round(needed(item) * cost);
};
const parLabel = (item: InventoryItem) => {
  const par = item.consumable?.parLevel;
  return par === null || par === undefined ? "—" : quantityLabel(par, item.unit);
};

const titles: Record<InventoryList, ReactNode> = {
  master: <T id="inventory-order.reorder.inventory">Inventory</T>,
  bar: <T id="inventory-order.reorder.bar-inventory">Bar Inventory</T>,
  kitchen: <T id="inventory-order.reorder.kitchen-ingredients">Kitchen Ingredients</T>,
};

// One list's order table: its items at or below par (the shared rule), or with
// All Items every item that can be ordered; never services. Each row's and the
// selection bar's Add to order list put items on the newest draft order list in
// the quantity shown: what an item at or below par needs, or what was typed. Any
// other item starts without one and needs it before it is added. The bar also has
// Change Location. An order list's Add items shows these tables with `onPick`,
// starting at All Items: the lines go to that page's unsaved Edit instead, saved
// with its Save changes. `onTyped` hears whether quantities typed here wait to be
// added.
export function ReorderTable({ list, onPick, onTyped }: {
  list: InventoryList; onPick?: (lines: OrderLine[]) => void; onTyped?: (list: InventoryList, typed: boolean) => void;
}) {
  const { can } = usePermissions();
  const [view, setView] = useState<"below" | "all">(onPick ? "all" : "below");
  const all = view === "all";
  const viewLabel = useCopy("inventory-order.reorder.view", "Items Shown");
  const belowLabel = useCopy("inventory-order.reorder.view.below-par", "Below Par");
  const allLabel = useCopy("inventory-order.reorder.view.all-items", "All Items");
  // The Search box searches every item of the view on the server.
  const { search, term } = usePagedSearch();
  const items = usePagedList(["inventory-items", "reorder", list, view, term], (cursor) =>
    inventoryApi.list({ list, orderable: true, belowPar: !all, search: term }, cursor),
  );
  const [typed, setTyped] = useState<TypedQuantities>({});
  const waiting = Object.values(typed).some((value) => value.trim() !== "");
  useEffect(() => onTyped?.(list, waiting), [list, onTyped, waiting]);
  const [missing, setMissing] = useState<string[]>([]);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const data = items.data ?? [];
  const show = (next: "below" | "all") => {
    setView(next);
    setMissing([]);
    setError("");
  };
  const type = (id: string, value: string) => {
    setTyped((current) => ({ ...current, [id]: value }));
    setMissing((current) => current.filter((other) => other !== id));
  };
  const add = async (ids: string[], clear?: () => void, fail: (reason: string) => void = setError) => {
    setError("");
    fail("");
    setAdded("");
    const chosen = chosenQuantities(data.filter((item) => ids.includes(item.id)), typed);
    setMissing(chosen.missing.map((item) => item.id));
    if (chosen.missing.length) {
      fail(quantityNeeded(chosen.missing.map((item) => item.name)));
      inputs.current.get(chosen.missing[0].id)?.focus();
      return;
    }
    try {
      if (onPick) {
        onPick(await orderListsApi.suggestedLines(ids, chosen.quantities));
        setAdded("picked");
      } else {
        const draft = await orderListsApi.addToDraft(ids, chosen.quantities);
        setAdded(draft.id);
        // The order lists table above shows the change.
        void queryClient.invalidateQueries({ queryKey: ["order-lists"] });
      }
      setTyped((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))));
      clear?.();
    } catch (cause) {
      fail((cause as Error).message);
    }
  };
  const canOrder = can("order_lists.write");
  // Not while picking lines for an order list.
  const canMove = !onPick && can(list === "kitchen" ? "recipes.write" : "inventory.write");
  const columns: ColumnDef<InventoryItem, unknown>[] = [
    {
      accessorKey: "name",
      header: "Item",
      cell: ({ row }) => <RecordBubble kind="item" id={row.original.id}>{row.original.name}</RecordBubble>,
    },
    { id: "onHand", header: "On Hand", accessorFn: (item) => quantityLabel(item.totalQuantity, item.unit) },
    { id: "par", header: "Par", accessorFn: parLabel },
    { id: "needed", header: "Needed", accessorFn: (item) => item.belowPar ? quantityLabel(needed(item), item.unit) : "—" },
    ...(canOrder
      ? [{
          id: "quantity",
          header: "Order Qty",
          enableSorting: false,
          cell: ({ row: { original: item } }: { row: { original: InventoryItem } }) => (
            <input className="order-quantity" type="number" min="0" step="any" inputMode="decimal"
              aria-label={`Order Quantity for ${item.name}`} aria-invalid={missing.includes(item.id) || undefined}
              ref={(node) => { if (node) inputs.current.set(item.id, node); else inputs.current.delete(item.id); }}
              value={typed[item.id] ?? suggestedQuantity(item)}
              onChange={(event) => type(item.id, event.target.value)} />
          ),
        } satisfies ColumnDef<InventoryItem, unknown>]
      : []),
    { id: "purchase", header: "Bought As", accessorFn: (item) => purchaseLabel(item.consumable) || "—" },
    {
      id: "cost",
      header: "Unit Cost",
      accessorFn: (item) => (item.consumable?.costHidden ? "Hidden" : centsLabel(item.consumable?.unitCostCents ?? null)),
      meta: { fieldGroup: "internal_cost" },
    },
    {
      id: "vendor",
      header: list === "bar" ? "Distributor" : "Vendor",
      accessorFn: (item) => item.consumable?.preferredVendor || "—",
    },
    {
      id: "estimate",
      header: "Est. Cost",
      accessorFn: (item) => (item.consumable?.costHidden ? "Hidden" : centsLabel(estimatedCents(item))),
      meta: { fieldGroup: "internal_cost" },
    },
    ...(canOrder
      ? [{
          id: "add",
          header: "",
          enableSorting: false,
          cell: ({ row }: { row: { original: InventoryItem } }) => (
            <Button variant="outline" aria-label={`Add ${row.original.name} to Order List`}
              onClick={(event) => { event.stopPropagation(); void add([row.original.id]); }}>
              <T id="inventory-order.reorder.add-to-order-list">Add to Order List</T>
            </Button>
          ),
        } satisfies ColumnDef<InventoryItem, unknown>]
      : []),
  ];
  return (
    <section className="panel" id={list === "kitchen" ? "kitchen" : `reorder-${list}`}>
      <div className="section-heading">
        <h2>{titles[list]}</h2>
        <LayoutRow rowKey={`inventory-order.reorder-${list}.heading`}>
          <LayoutItem id="inventory-order.reorder.view" name="Below Par or All Items">
            <SegmentedControl quiet label={viewLabel} value={view} onChange={show}
              options={[{ value: "below", label: belowLabel }, { value: "all", label: allLabel }]} />
          </LayoutItem>
        </LayoutRow>
      </div>
      <ErrorText message={error} />
      {added && onPick ? (
        <p role="status"><T id="inventory-order.reorder.added-unsaved">Added to the list. Save changes to keep it.</T></p>
      ) : added && (
        <p role="status">
          <T id="inventory-order.reorder.added">Added to the draft order list.</T>{" "}
          <Link to={`/inventory/orders/${added}`}><T id="inventory-order.reorder.open-list">Open List</T></Link>
        </p>
      )}
      {items.error ? (
        <ErrorText message={items.error} />
      ) : items.loading && !items.data ? (
        <LoadingSkeleton />
      ) : !data.length && !term && !search.value && !items.refreshing ? (
        // With a search the table stays, so its box can be cleared.
        all ? (
          <EmptyState icon={PackageCheck} title={<T id="inventory-order.reorder.nothing-to-order">No items to order</T>} />
        ) : (
          <EmptyState icon={PackageCheck}
            title={<T id="inventory-order.reorder.nothing-needs-reordering">Nothing needs reordering</T>}
            action={{ label: <T id="inventory-order.reorder.show-all-items">All Items</T>, onClick: () => show("all") }}
          />
        )
      ) : (
        <>
          <DataTable
            copyKey={`inventory-order.reorder-${list}`}
            selection={canOrder || canMove ? {
              rowId: (row) => row.id,
              actions: (ids, clear, fail) => <>
                {canOrder && (
                  <SelectionAction icon={ClipboardPlus} onClick={() => void add(ids, clear, fail)}>
                    <T id="inventory-order.reorder.add-selected">Add to Order List</T>
                  </SelectionAction>
                )}
                {canMove && (
                  <ChangeLocation kind={list === "kitchen" ? "storage" : "location"} items={data} ids={ids} fail={fail}
                    onMoved={(skipped) => { setError(skipped); clear(); items.reload(); }} />
                )}
              </>,
            } : undefined}
            data={data}
            columns={columns}
            label={all ? <T id="inventory-order.reorder.items">items</T> : <T id="inventory-order.reorder.items-to-reorder">items to reorder</T>}
            labelOne={all ? <T id="inventory-order.reorder.items-one">item</T> : <T id="inventory-order.reorder.items-to-reorder-one">item to reorder</T>}
            exportName={`reorder-${list}`}
            exportAll={items.loadAll}
            paging={items}
            search={search}
          />
        </>
      )}
    </section>
  );
}

// The Inventory screen's Order tab at /inventory/order: New order list
// and Approvals at the top (no button to this page itself), the Order
// lists | Approvals tabs, the order lists table, then what each list
// needs to reorder. Kitchen › Ingredients' Order button opens #kitchen.
export function OrderTab() {
  const { can } = usePermissions();
  return (
    <>
      <InventoryHeading tab="order">
        <Allowed action="approvals.read">
          <Button variant="outline" asChild>
            <Link to="/inventory/order/approvals"><T id="inventory-order.order-tab.approvals">Approvals</T></Link>
          </Button>
        </Allowed>
        <Allowed action="order_lists.write">
          <LayoutItem id="inventory-order.new-order-list" name="New Order List"><NewOrderListButton /></LayoutItem>
        </Allowed>
      </InventoryHeading>
      <OrderTabs current="lists" />
      <PageGrid pageKey="inventory.order">
        <Block id="order-lists" name="Order Lists" h={24}>
          <OrderListsTable />
        </Block>
        {can("inventory.read") && (
          <Block id="reorder-master" name="Inventory to Reorder" h={16}>
            <ReorderTable list="master" />
          </Block>
        )}
        {can("inventory.read") && (
          <Block id="reorder-bar" name="Bar Inventory to Reorder" h={16}>
            <ReorderTable list="bar" />
          </Block>
        )}
        {/* Kitchen ingredients are the kitchen's list. */}
        {can("recipes.read") && (
          <Block id="reorder-kitchen" name="Kitchen Ingredients to Reorder" h={16}>
            <ReorderTable list="kitchen" />
          </Block>
        )}
      </PageGrid>
    </>
  );
}
