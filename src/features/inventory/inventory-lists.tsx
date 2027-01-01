import { useDeletable } from "../../app/live-edit/deletable";
import { Allowed } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Carrot, Layers, Package, Plus, Wine } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import {
  barCategories,
  barContainerLabels,
  barSubcategories,
  barTierLabels,
  barTierSchema,
  type InventoryItem,
  type SectionKind,
} from "../../../shared/inventory";
import { unitLabel, unitSchema } from "../../../shared/units";
import { inventoryApi, sectionsApi } from "../../services/core";
import { inventoryCategoriesApi } from "../../services/inventory-categories";
import { useResource } from "../../app/useResource";
import { useDebounced, usePagedList, usePagedSearch } from "../../app/paging";
import {
  Button,
  SearchInput,
  FilterBar,
  DataTable,
  ErrorText,
  SelectionDropdown,
  type CardShows,
} from "../../components/shared";
import { ChangeLocation, SetVendor } from "./inventory-bulk";
import { ItemForm } from "./inventory-item-form";
import { useListLabels } from "../common/list-fields";
import {
  barTierLabel,
  centsLabel,
  dateTimeLabel,
  purchaseLabel,
  quantityLabel,
} from "./inventory-labels";
import "./inventory.css";
import { IngredientStockPill, KitchenHeading, ingredientStockText } from "../kitchen/kitchen-screen";
import { InventoryHeading, StockPill, stockLabel, stockState } from "./inventory-screen";
import { IngredientCard, StockCard } from "./inventory-cards";
import { StartCount } from "./stock-counts";
import { photosBlock } from "../../../shared/page-layout-defaults";
import { PhotosCard } from "../documents/photos-card";
import { RoundCheck } from "../../components/ui/round-check";
import { useTableWhere } from "../../components/table-filters";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { Plural, T, useCopy, LabelT, joined } from "../../app/copy";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";

// Unit cost in a CSV file: dollars without formatting, blank when unknown.
const costCsv = (item: InventoryItem) => {
  const cents = item.consumable?.unitCostCents;
  return cents === null || cents === undefined ? "" : (cents / 100).toFixed(2);
};

// The list filters pick any number of values.
function SectionFilter({
  value,
  onChange,
  kind,
  label = "Location",
}: {
  value: string[];
  onChange: (value: string[]) => void;
  kind?: SectionKind;
  label?: string;
}) {
  const sections = useResource(
    ["sections", { kind }],
    () => sectionsApi.list({ kind }),
    { reference: true },
  );
  return <MultiFilter label={label} options={(sections.data ?? []).map((section) => ({ value: section.id, label: section.name }))} value={value} onChange={onChange} />;
}

// The list's inventory categories, and the types of the chosen ones (of every
// category on the list when none is chosen).
function useClassification(kind: string) {
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  const categories = (catalog.data?.categories ?? []).filter((entry) => entry.kind === kind ||
    // The Master list holds rentals, services and supplies.
    (kind === "master" && ["rental", "service", "supply"].includes(entry.kind)));
  const typesOf = (chosen: string[]) => (catalog.data?.types ?? []).filter((entry) =>
    chosen.length ? chosen.includes(entry.categoryId) : categories.some((category) => category.id === entry.categoryId));
  return { categories, typesOf };
}
// Choosing categories drops the chosen types that aren't in them.
function InventoryCategoryFilter({ kind, categoryId, typeId, onCategory, onType }: {
  kind: string;
  categoryId: string[];
  typeId: string[];
  onCategory: (ids: string[]) => void;
  onType: (ids: string[]) => void;
}) {
  const { categories, typesOf } = useClassification(kind);
  return (
    <MultiFilter label="Inventory Category" value={categoryId}
      options={categories.map((entry) => ({ value: entry.id, label: kind === "master" ? `${entry.kind} · ${entry.name}` : entry.name }))}
      onChange={(next) => {
        onCategory(next);
        const kept = typesOf(next).map((entry) => entry.id);
        if (typeId.some((id) => !kept.includes(id))) onType(typeId.filter((id) => kept.includes(id)));
      }} />
  );
}
// Each type sits under its category's name.
function InventoryTypeFilter({ kind, categoryId, typeId, onType }: {
  kind: string;
  categoryId: string[];
  typeId: string[];
  onType: (ids: string[]) => void;
}) {
  const { categories, typesOf } = useClassification(kind);
  const nameOf = (id: string) => categories.find((category) => category.id === id)?.name;
  return (
    <MultiFilter label="Inventory Type" value={typeId}
      options={typesOf(categoryId).map((entry) => ({ value: entry.id, label: entry.name, group: nameOf(entry.categoryId) }))}
      onChange={onType} />
  );
}

// How a consumable is bought, one stored field per column: purchase
// unit, pack count, and each size with its unit. Each saves through the inline
// endpoint. Pack count and each size start hidden; Columns shows them.
function purchaseColumns(
  save: (item: InventoryItem, field: string, value: string) => Promise<void>,
  canEdit: (item: InventoryItem) => boolean,
): ColumnDef<InventoryItem, unknown>[] {
  const editable = (item: InventoryItem) => canEdit(item) && Boolean(item.consumable);
  const units = unitSchema.options.map((unit) => ({ value: unit, label: unitLabel(unit) }));
  return [
    {
      id: "purchase",
      header: "Bought As",
      accessorFn: (item) => purchaseLabel(item.consumable),
      // The trigger reads like the column ("case of 12 × 750 ml"); the menu picks the unit.
      meta: { edit: "select", canEdit: editable, editValue: (item) => item.consumable?.purchaseUnit ?? "",
        editDisplay: (item) => purchaseLabel(item.consumable), editOptions: units, onEdit: (item, value) => save(item, "consumable.purchaseUnit", value) },
    },
    {
      id: "packCount",
      header: "Pack Count",
      accessorFn: (item) => item.consumable?.packCount ?? "",
      meta: { defaultHidden: true, edit: "number", canEdit: editable, onEdit: (item, value) => save(item, "consumable.packCount", value) },
    },
    {
      id: "eachSize",
      header: "Each Size",
      accessorFn: (item) => item.consumable?.eachSize ? Number(item.consumable.eachSize.quantity) : "",
      meta: { defaultHidden: true, edit: "number", canEdit: editable, onEdit: (item, value) => save(item, "consumable.eachSize.quantity", value) },
    },
    {
      id: "eachUnit",
      header: "Each Unit",
      accessorFn: (item) => item.consumable?.eachSize ? unitLabel(item.consumable.eachSize.unit) : "",
      meta: { defaultHidden: true, edit: "select", canEdit: editable, editValue: (item) => item.consumable?.eachSize?.unit ?? "",
        editOptions: units, onEdit: (item, value) => save(item, "consumable.eachSize.unit", value) },
    },
  ];
}

// When an item's stock was last counted, and by whom (from the old
// Counts page).
function countedColumns(): ColumnDef<InventoryItem, unknown>[] {
  return [
    {
      id: "lastCounted",
      header: "Last Counted",
      accessorFn: (item) => item.lastCountedAt ?? "",
      cell: ({ row }) => (row.original.lastCountedAt ? dateTimeLabel(row.original.lastCountedAt) : "—"),
    },
    {
      id: "lastCountedBy",
      header: "Last Counted By",
      accessorFn: (item) => item.lastCountedBy ?? "—",
    },
  ];
}

// Category, then Type; Type starts hidden and Columns shows it.
function classificationColumns(
  catalog: Awaited<ReturnType<typeof inventoryCategoriesApi.list>> | undefined,
  save: (item: InventoryItem, field: string, value: string) => Promise<void>,
  canEdit: (item: InventoryItem) => boolean,
  admin: boolean,
  reload: () => Promise<unknown>,
): ColumnDef<InventoryItem, unknown>[] {
  return [
    { accessorKey: "categoryId", header: "Category",
      meta: { edit: "select", canEdit,
        editCreate: admin ? async (item, name) => {
          const kind = item.kind === "consumable" ? item.subtype ?? "supply" : item.kind;
          const created = await inventoryCategoriesApi.createCategory(kind, name);
          await reload();
          return created.id;
        } : undefined,
        editOptions: (item) => [
          { value: "", label: "None" },
          ...(catalog?.categories ?? []).filter((row) => row.kind === (item.kind === "consumable" ? item.subtype : item.kind))
            .map((row) => ({ value: row.id, label: row.name })),
        ],
        onEdit: (item, value) => save(item, "categoryId", value),
      },
      cell: ({ row }) => catalog?.categories.find((entry) => entry.id === row.original.categoryId)?.name ?? "—",
    },
    { accessorKey: "typeId", header: "Type",
      meta: { defaultHidden: true, edit: "select", canEdit: (item) => canEdit(item) && Boolean(item.categoryId),
        editCreate: admin ? async (item, name) => {
          if (!item.categoryId) throw new Error("Choose a category first.");
          const created = await inventoryCategoriesApi.createType(item.categoryId, name);
          await reload();
          return created.id;
        } : undefined,
        editOptions: (item) => [
          { value: "", label: "None" },
          ...(catalog?.types ?? []).filter((row) => row.categoryId === item.categoryId)
            .map((row) => ({ value: row.id, label: row.name })),
        ],
        onEdit: (item, value) => save(item, "typeId", value),
      },
      cell: ({ row }) => catalog?.types.find((entry) => entry.id === row.original.typeId)?.name ?? "—",
    },
  ];
}

// A card's category: the item's inventory category, else the older category it
// is filed under (on the Bar list a column of its own), unless its column is hidden.
const cardCategory = (item: InventoryItem, catalog: Awaited<ReturnType<typeof inventoryCategoriesApi.list>> | undefined, shows: CardShows, olderColumn = "categoryId") =>
  (shows("categoryId") && catalog?.categories.find((entry) => entry.id === item.categoryId)?.name) || (shows(olderColumn) ? item.category : "");

// The Inventory screen's Inventory tab: the Master inventory
// list (rentals, decor, supplies and services; bar stock and ingredients have
// their own lists). Filters (category, type, vendor, location, below par) and
// the "Inventory" table: Open, Item, Kind (always "Rental"), Category, Type, On
// hand (the total; the item page shows each location), Par, Stock, Storage,
// Vendor, Unit cost, how it's bought, Last counted and Last counted by, then the
// item's other stored fields. On hand comes from counts and Unit cost
// from receiving, so neither is edited here. Bulk: Change Location, Set vendor
// (consumables), Delete (reserved items are skipped).
export function InventoryList() {
  const navigate = useNavigate();
  const { actor, can } = usePermissions();
  const [categoryId, setCategoryId] = useState<string[]>([]);
  const [typeId, setTypeId] = useState<string[]>([]);
  const [sectionId, setSectionId] = useState<string[]>([]);
  const [vendor, setVendor] = useState<string[]>([]);
  const [belowPar, setBelowPar] = useState(false);
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({
    categoryId: [categoryId, setCategoryId, []], typeId: [typeId, setTypeId, []], sectionId: [sectionId, setSectionId, []],
    vendor: [vendor, setVendor, []], belowPar: [belowPar, setBelowPar, false], archived: [archived, setArchived, false],
  });
  const [create, setCreate] = useState(false);
  const [bulkError, setBulkError] = useState("");
  // Filters run on the server across every item.
  const tableWhere = useTableWhere("inventory-lists.inventory-list");
  // The table's Search box searches every item on the server.
  const { search, term } = usePagedSearch();
  const items = usePagedList(
    ["inventory-items", "list", tableWhere, archived, categoryId, typeId, sectionId, vendor, belowPar, term],
    (cursor) =>
      inventoryApi.list(
        {
          list: "master",
          archived,
          categoryId,
          typeId,
          sectionId,
          vendor,
          belowPar: belowPar || undefined,
          tableWhere,
          search: term,
        },
        cursor,
      ),
  );
  const deletable = useDeletable("inventory_item", () => items.reload());
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  const storage = useResource(["sections", { kind: "location" }], () => sectionsApi.list({ kind: "location" }), { reference: true });
  const canEdit = (item: InventoryItem) => can("inventory.write") && (item.kind === "consumable" || can("rentals.apply_directly"));
  const consumableEdit = (item: InventoryItem) => canEdit(item) && Boolean(item.consumable);
  const save = async (item: InventoryItem, field: string, value: string) => {
    items.saved(await inventoryApi.inline(item.id, field, value, item.updatedAt));
  };
  const data = items.data ?? [];
  const vendors = [...new Set(data.map(vendorOf).filter(Boolean))].sort();
  const columns: ColumnDef<InventoryItem, unknown>[] = [
    { accessorKey: "name", header: "Name", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "name", value) } },
    { accessorKey: "item", header: "Item", meta: { edit: "text", canEdit, onEdit: (row, value) => save(row, "item", value) } },
    { accessorKey: "subitem", header: "Subitem", meta: { edit: "text", canEdit, onEdit: (row, value) => save(row, "subitem", value) } },
    // Every Master item reads "Rental"; the item form's Admin-only
    // Stock tracking says whether it's returned, used up or not stocked.
    {
      id: "kind",
      header: "Kind",
      accessorFn: () => "Rental",
      cell: () => <T id="inventory-lists.inventory-list.rental">Rental</T>,
    },
    ...classificationColumns(catalog.data, save, canEdit, can("inventory.sections"), () => catalog.refresh()),
    {
      id: "quantity",
      header: "On Hand",
      accessorFn: (item) => (item.kind === "service" ? null : item.totalQuantity),
      sortFn: "basic",
      cell: (c) => (c.row.original.kind === "service" ? "—" : quantityLabel(c.row.original.totalQuantity, c.row.original.unit)),
    },
    {
      id: "par",
      header: "Par",
      accessorFn: (item) => item.consumable?.parLevel ?? "",
      meta: { edit: "number", canEdit: consumableEdit, onEdit: (item, value) => save(item, "consumable.parLevel", value) },
    },
    {
      id: "stock",
      header: "Stock",
      accessorFn: (item) => stockLabel(stockState(item)),
      cell: ({ row }) => <StockPill state={stockState(row.original)} />,
    },
    {
      id: "storage",
      header: "Location",
      accessorFn: locationOf,
      meta: { edit: "select", canEdit: consumableEdit, editValue: (item) => item.consumable?.storageSectionId ?? "",
        editOptions: [{ value: "", label: "None" }, ...(storage.data ?? []).map((section) => ({ value: section.id, label: section.name }))],
        onEdit: (item, value) => save(item, "consumable.storageSectionId", value) },
    },
    {
      id: "vendor",
      header: "Vendor",
      accessorFn: vendorOf,
      meta: { edit: "text", canEdit: consumableEdit, editValue: (item) => item.consumable?.preferredVendor ?? "",
        onEdit: (item, value) => save(item, "consumable.preferredVendor", value) },
    },
    {
      id: "cost",
      header: "Unit Cost",
      accessorFn: (item) => item.consumable?.unitCostCents ?? null,
      cell: ({ row }) => (row.original.consumable?.unitCostCents == null ? "—" : centsLabel(row.original.consumable.unitCostCents)),
    },
    // The old Supplies and Counts pages' fields.
    ...purchaseColumns(save, canEdit),
    ...countedColumns(),
    // The item's other stored fields, edited here too.
    {
      accessorKey: "code",
      header: "Code",
      cell: (c) => <span className="sku">{(c.getValue() as string) || "—"}</span>,
      meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "code", value) },
    },
    { accessorKey: "group", header: "Group", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "group", value) } },
    { accessorKey: "tier", header: "Tier", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "tier", value) } },
    { accessorKey: "color", header: "Color", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "color", value) } },
  ];
  // Bulk changes on consumables; other kinds are skipped with a note.
  const bulk = async (ids: string[], clear: () => void, field: string, value: string) => {
    setBulkError("");
    const skipped: string[] = [];
    for (const id of ids) {
      const item = data.find((row) => row.id === id);
      if (!item?.consumable || !canEdit(item)) { if (item) skipped.push(item.name); continue; }
      try { await inventoryApi.inline(item.id, field, value, item.updatedAt); }
      catch (cause) { skipped.push(`${item.name} (${(cause as Error).message})`); }
    }
    if (skipped.length) setBulkError(skipped.join(", "));
    clear();
    items.reload();
  };
  const selection = {
    rowId: (row: InventoryItem) => row.id,
    ...deletable,
    actions: can("inventory.write")
      ? (ids: string[], clear: () => void, fail: (reason: string) => void) => <>
        <ChangeLocation kind="location" items={data} ids={ids} fail={fail}
          onMoved={(skipped) => { setBulkError(skipped); clear(); items.reload(); }} />
        <SetVendor onSet={(name) => bulk(ids, clear, "consumable.preferredVendor", name)} />
      </>
      : undefined,
  };
  return (
    <>
      <InventoryHeading tab="inventory">
        <LayoutItem id="inventory-lists.start-count" name="Start Count"><Allowed action="inventory.count">
          <StartCount />
        </Allowed></LayoutItem>
        {actor && (can("inventory.write") || can("inventory.changes.request")) && (
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="inventory-lists.inventory-list.new-item">New Item</T>
          </Button>
        )}
      </InventoryHeading>
      <PageGrid pageKey="inventory.list">
        <Block id="photos" name="Photos" h={photosBlock.h} fold={false} fit><PhotosCard area="inventory" /></Block>
        <Block id="list" name="List" h={24}>
          <FilterBar table="inventory-lists.inventory-list" state={filters}>
            <FilterItem id="inventory-category" name="Inventory Category" keys={["categoryId"]}>
              <InventoryCategoryFilter kind="master" categoryId={categoryId} typeId={typeId} onCategory={setCategoryId} onType={setTypeId} />
            </FilterItem>
            <FilterItem id="inventory-type" name="Inventory Type" keys={["typeId"]}>
              <InventoryTypeFilter kind="master" categoryId={categoryId} typeId={typeId} onType={setTypeId} />
            </FilterItem>
            <FilterItem id="vendor" name="Vendor">
              <MultiFilter label="Vendor" value={vendor} onChange={setVendor}
                options={[...new Set([...vendors, ...vendor])].map((name) => ({ value: name, label: name }))} />
            </FilterItem>
            <FilterItem id="location" name="Location" keys={["sectionId"]}>
              <SectionFilter value={sectionId} onChange={setSectionId} kind="location" />
            </FilterItem>
            <FilterItem id="below-par" name="Below Par Only" keys={["belowPar"]}>
              <label className="checkbox-filter">
                <RoundCheck checked={belowPar} onChange={(e) => setBelowPar(e.target.checked)} />
                <T id="inventory-lists.inventory-list.below-par-only">Below Par Only</T>
              </label>
            </FilterItem>
            <FilterItem id="archived" name="Show Archived">
              <label className="checkbox-filter">
                <RoundCheck checked={archived} onChange={(e) => setArchived(e.target.checked)} />
                <T id="inventory-lists.inventory-list.show-archived">Show Archived</T>
              </label>
            </FilterItem>
          </FilterBar>
          {bulkError && <ErrorText message={<T id="inventory-lists.inventory-list.skipped" values={{ names: bulkError }}>{"Skipped: {names}"}</T>} />}
          {items.error ? (
            <ErrorText message={items.error} />
          ) : (
            <>
              <DataTable loading={!items.data} selection={selection} copyKey="inventory-lists.inventory-list"
                empty={{
                  title: <T id="inventory-lists.inventory-list.empty">No inventory items yet.</T>,
                  icon: Package,
                  action: actor && (can("inventory.write") || can("inventory.changes.request"))
                    ? { label: <T id="inventory-lists.inventory-list.new-item">New Item</T>, onClick: () => setCreate(true) } : undefined,
                }}
                data={data}
                columns={columns}
                onRow={(item) => navigate(`/inventory/${item.id}`)}
                phoneCard={(item, shows) => <StockCard item={item} shows={shows} icon={Package} onHand="quantity"
                  category={cardCategory(item, catalog.data, shows)} location={locationOf(item)} />}
                label={<T id="inventory-lists.inventory-list.items-3">items</T>} labelOne={<T id="inventory-lists.inventory-list.items-3-one">item</T>}
                exportName="inventory"
                exportAll={items.loadAll}
                paging={items}
                search={search}
                tip={<T id="inventory-lists.inventory-list.click-a-cell-to-edit">{"Click a cell to edit it (On hand changes through a stock count; Unit Cost comes from receiving). Category and Type dropdowns let Admins add new ones. Drag, Shift+click or Ctrl/Cmd+click to select; Delete or Ctrl+Z."}</T>}
              />
            </>
          )}
        </Block>
      </PageGrid>
      {create && (
        <ItemForm
          opensPage
          onClose={() => setCreate(false)}
          onSaved={(item) => navigate(`/inventory/${item.id}`)}
        />
      )}
    </>
  );
}

// Where an item is kept: a consumable's own location, else wherever its stock is.
const locationOf = (item: InventoryItem) =>
  item.consumable?.storageSectionName ?? [...new Set(item.stock.map((level) => level.sectionName))].join(", ");
const vendorOf = (item: InventoryItem) => item.consumable?.preferredVendor || item.rental?.vendorName || "";

// The kitchen ingredient catalog: the Kitchen Ingredients
// list, at /kitchen/ingredients.
export function IngredientList() {
  const searchIngredientsPlaceholder = useCopy("inventory-lists.ingredient-list.search-ingredients.placeholder", "Search ingredients…");
  const vendorPlaceholder = useCopy("inventory-lists.ingredient-list.vendor.placeholder", "Vendor");
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState<string[]>([]);
  const [typeId, setTypeId] = useState<string[]>([]);
  const [vendor, setVendor] = useState("");
  const [sectionId, setSectionId] = useState<string[]>([]);
  const [belowPar, setBelowPar] = useState(false);
  const filters = useFilterSet({
    search: [search, setSearch, ""], category: [category, setCategory, []], categoryId: [categoryId, setCategoryId, []],
    typeId: [typeId, setTypeId, []], vendor: [vendor, setVendor, ""], sectionId: [sectionId, setSectionId, []], belowPar: [belowPar, setBelowPar, false],
  });
  const [create, setCreate] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const term = useDebounced(search.trim());
  const vendorTerm = useDebounced(vendor.trim());
  const tableWhere = useTableWhere("inventory-lists.ingredient-list");
  const items = usePagedList(
    ["inventory-items", "ingredients", tableWhere, category, categoryId, typeId, sectionId, belowPar, term, vendorTerm],
    (cursor) =>
      inventoryApi.list(
        {
          list: "kitchen",
          category,
          categoryId,
          typeId,
          sectionId,
          belowPar,
          search: term || undefined,
          vendor: vendorTerm ? [vendorTerm] : undefined,
          tableWhere,
        },
        cursor,
      ),

  );
  const deletable = useDeletable("inventory_item", () => items.reload());
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  // Kitchen Ingredients are the kitchen's list.
  const canEdit = () => can("recipes.write");
  const storageSections = useResource(["sections", { kind: "storage" }], () => sectionsApi.list({ kind: "storage" }), { reference: true });
  const save = async (item: InventoryItem, field: string, value: string) => {
    items.saved(await inventoryApi.inline(item.id, field, value, item.updatedAt));
  };
  // Business settings' categories, archived ones included so old items
  // can still be found.
  const listed = useListLabels("ingredient_category");
  const categories = [
    ...new Set([...listed, ...(items.data ?? []).map((item) => item.category)]),
  ].filter(Boolean);
  const data = items.data ?? [];
  const columns: ColumnDef<InventoryItem, unknown>[] = [
    { accessorKey: "name", header: "Ingredient", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "name", value) } },
    ...classificationColumns(catalog.data, save, canEdit, can("inventory.sections"), () => catalog.refresh()),
    ...purchaseColumns(save, canEdit),
    {
      id: "recipeUnit",
      header: "Recipe Unit",
      accessorFn: (item) =>
        item.consumable?.recipeUnit
          ? unitLabel(item.consumable.recipeUnit)
          : "—",
      meta: { edit: "select", canEdit, editValue: (item) => item.consumable?.recipeUnit ?? "",
        editOptions: [{ value: "", label: "None" }, ...unitSchema.options.map((unit) => ({ value: unit, label: unitLabel(unit) }))],
        onEdit: (item, value) => save(item, "consumable.recipeUnit", value) },
    },
    {
      id: "cost",
      header: "Unit Cost",
      accessorFn: (item) =>
        item.consumable?.costHidden
          ? "Hidden"
          : centsLabel(item.consumable?.unitCostCents ?? null),
      meta: { fieldGroup: "internal_cost", csv: costCsv },
    },
    {
      id: "vendor",
      header: "Vendor",
      accessorFn: (item) => item.consumable?.preferredVendor ?? "",
      meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "consumable.preferredVendor", value) },
    },
    {
      id: "storage",
      header: "Storage",
      accessorFn: (item) => item.consumable?.storageSectionName ?? "—",
      meta: { edit: "select", canEdit, editValue: (item) => item.consumable?.storageSectionId ?? "",
        editOptions: [{ value: "", label: "None" }, ...(storageSections.data ?? []).map((section) => ({ value: section.id, label: section.name }))],
        onEdit: (item, value) => save(item, "consumable.storageSectionId", value) },
    },
    {
      id: "onHand",
      header: "On Hand",
      accessorFn: (item) => item.totalQuantity,
      sortFn: "basic",
      cell: (c) => (
        <>
          {quantityLabel(c.row.original.totalQuantity, c.row.original.unit)}
          {c.row.original.belowPar && (
            <span className="badge warning"><T id="inventory-lists.ingredient-list.below-par">Below Par</T></span>
          )}
        </>
      ),
      // The registry's On hand, so the Columns list offers it once.
      meta: { field: { source: "inventory", key: "totalQuantity" } },
    },
    // Par and the stock state.
    {
      id: "par",
      header: "Par",
      accessorFn: (item) => item.consumable?.parLevel ?? "",
      meta: { edit: "number", canEdit, onEdit: (item, value) => save(item, "consumable.parLevel", value) },
    },
    {
      id: "stock",
      header: "Stock",
      accessorFn: ingredientStockText,
      cell: ({ row }) => <IngredientStockPill item={row.original} />,
    },
  ];
  // Bulk on the Kitchen › Ingredients tab: Change Location, Set vendor.
  const applyBulk = (ids: string[], clear: () => void) => async (field: string, value: string) => {
    setBulkError("");
    const failed: string[] = [];
    for (const id of ids) {
      const item = data.find((row) => row.id === id);
      if (!item) continue;
      try { await inventoryApi.inline(item.id, field, value, item.updatedAt); }
      catch (cause) { failed.push(`${item.name} (${(cause as Error).message})`); }
    }
    if (failed.length) setBulkError(failed.join(", "));
    clear();
    items.reload();
  };
  return (
    <>
      <KitchenHeading tab="ingredients">
        {/* what's below par is ordered from the Order tab. */}
        <Button variant="outline" asChild>
          <Link to="/inventory/order#kitchen"><T id="inventory-lists.ingredient-list.order">Order</T></Link>
        </Button>
        <LayoutItem id="inventory-lists.start-storage-count" name="Start Count"><Allowed action="inventory.count">
          <StartCount kind="storage" />
        </Allowed></LayoutItem>
        <Allowed action="recipes.write">
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="inventory-lists.ingredient-list.new-ingredient">New Ingredient</T>
          </Button>
        </Allowed>
      </KitchenHeading>
      {bulkError && <ErrorText message={<T id="inventory-lists.ingredient-list.not-changed" values={{ names: bulkError }}>{"Not changed: {names}"}</T>} />}
      <PageGrid pageKey="inventory.consumables">
        <Block id="list" name="List" h={24}>
          <FilterBar table="inventory-lists.ingredient-list" state={filters}>
            <FilterItem id="search" name="Search">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={searchIngredientsPlaceholder}
                copyId="inventory-lists.ingredient-list.search-ingredients.placeholder"
              />
            </FilterItem>
            <FilterItem id="category" name="Category">
              <MultiFilter label="Category" options={categories.map((option) => ({ value: option, label: option }))} value={category} onChange={setCategory} />
            </FilterItem>
            <FilterItem id="inventory-category" name="Inventory Category" keys={["categoryId"]}>
              <InventoryCategoryFilter kind="ingredient" categoryId={categoryId} typeId={typeId} onCategory={setCategoryId} onType={setTypeId} />
            </FilterItem>
            <FilterItem id="inventory-type" name="Inventory Type" keys={["typeId"]}>
              <InventoryTypeFilter kind="ingredient" categoryId={categoryId} typeId={typeId} onType={setTypeId} />
            </FilterItem>
            {/* a text filter is a fixed-width search pill. */}
            <FilterItem id="vendor" name="Vendor">
              <SearchInput className="filter-search-pill" value={vendor} onChange={setVendor}
                placeholder={vendorPlaceholder} copyId="inventory-lists.ingredient-list.vendor.placeholder" />
            </FilterItem>
            <FilterItem id="storage-area" name="Storage Area" keys={["sectionId"]}>
              <SectionFilter
                value={sectionId}
                onChange={setSectionId}
                kind="storage"
                label="Storage Area"
              />
            </FilterItem>
            <FilterItem id="below-par" name="Below Par Only" keys={["belowPar"]}>
              <label className="checkbox-filter">
                <RoundCheck
                  checked={belowPar}
                  onChange={(e) => setBelowPar(e.target.checked)}
                />
                <T id="inventory-lists.ingredient-list.below-par-only">Below Par Only</T>
              </label>
            </FilterItem>
            <span className="result-count">
              {items.hasMore ? <T id="inventory-lists.ingredient-list.shown-more" values={{ dataCount: data.length }}>{"{dataCount}+ ingredients"}</T> : <Plural id="inventory-lists.ingredient-list.shown" count={data.length} values={{ dataCount: data.length }} one="{dataCount} ingredient" other="{dataCount} ingredients" />}
            </span>
          </FilterBar>
          {items.error ? (
            <ErrorText message={items.error} />
          ) : (
          <DataTable loading={!items.data} search={false} copyKey="inventory-lists.ingredient-list"
            empty={{
              title: <T id="inventory-lists.ingredient-list.empty">No ingredients yet.</T>,
              icon: Carrot,
              action: { label: <T id="inventory-lists.ingredient-list.new-ingredient">New Ingredient</T>, onClick: () => setCreate(true), allowed: "recipes.write" },
            }}
            selection={{
              rowId: (row) => row.id,
              ...deletable,
              actions: can("recipes.write")
                ? (ids, clear, fail) => <>
                  <ChangeLocation kind="storage" items={data} ids={ids} fail={fail}
                    onMoved={(skipped) => { setBulkError(skipped); clear(); items.reload(); }} />
                  <SetVendor onSet={(name) => applyBulk(ids, clear)("consumable.preferredVendor", name)} />
                </>
                : undefined,
            }}
            data={data}
            columns={columns}
            onRow={(item) => navigate(`/inventory/${item.id}`)}
            phoneCard={(item, shows) => <IngredientCard item={item} shows={shows} category={cardCategory(item, catalog.data, shows)} />}
            label={<T id="inventory-lists.ingredient-list.ingredients-2">ingredients</T>} labelOne={<T id="inventory-lists.ingredient-list.ingredients-2-one">ingredient</T>}
            exportName="ingredients"
            exportAll={items.loadAll}
            paging={items}
          />
          )}
        </Block>
      </PageGrid>
      {create && (
        <ItemForm
          preset={{ kind: "consumable", subtype: "ingredient" }}
          onClose={() => setCreate(false)}
          onSaved={() => items.reload()}
        />
      )}
    </>
  );
}

// Bar stock: the Bar Inventory list, counted, flagged below
// par and costed like ingredients. Bar stock is kept at locations, which no bar
// table shows unless Columns turns Location on here; a phone's card shows it.
export function BarList() {
  const searchNameOrBrandPlaceholder = useCopy("inventory-lists.bar-list.search-name-or-brand.placeholder", "Search name or brand…");
  const distributorPlaceholder = useCopy("inventory-lists.bar-list.distributor.placeholder", "Distributor");
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState<string[]>([]);
  const [typeId, setTypeId] = useState<string[]>([]);
  const [subcategory, setSubcategory] = useState<string[]>([]);
  const [tier, setTier] = useState<string[]>([]);
  const [distributor, setDistributor] = useState("");
  const [belowPar, setBelowPar] = useState(false);
  const filters = useFilterSet({
    search: [search, setSearch, ""], category: [category, setCategory, []], categoryId: [categoryId, setCategoryId, []],
    typeId: [typeId, setTypeId, []], subcategory: [subcategory, setSubcategory, []], tier: [tier, setTier, []],
    distributor: [distributor, setDistributor, ""], belowPar: [belowPar, setBelowPar, false],
  });
  // The subcategories of the chosen categories (every one when none is chosen).
  const subcategoriesOf = (chosen: string[]) => Object.entries(barSubcategories)
    .filter(([parent]) => !chosen.length || chosen.includes(parent))
    .flatMap(([parent, options]) => options.map((option) => ({ value: option, label: option, group: parent })));
  const [create, setCreate] = useState(false);
  const term = useDebounced(search.trim());
  const distributorTerm = useDebounced(distributor.trim());
  const tableWhere = useTableWhere("inventory-lists.bar-list");
  const items = usePagedList(
    ["inventory-items", "bar", tableWhere, category, categoryId, typeId, subcategory, tier, belowPar, term, distributorTerm],
    (cursor) =>
      inventoryApi.list(
        {
          list: "bar",
          category,
          categoryId,
          typeId,
          subcategory,
          tier,
          belowPar,
          search: term || undefined,
          vendor: distributorTerm ? [distributorTerm] : undefined,
          tableWhere,
        },
        cursor,
      ),
  );
  const deletable = useDeletable("inventory_item", () => items.reload());
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  const canEdit = () => can("inventory.write");
  const save = async (item: InventoryItem, field: string, value: string) => {
    items.saved(await inventoryApi.inline(item.id, field, value, item.updatedAt));
  };
  const data = items.data ?? [];
  const columns: ColumnDef<InventoryItem, unknown>[] = [
    { accessorKey: "name", header: "Item", meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "name", value) } },
    {
      id: "brand",
      header: "Brand / Varietal",
      accessorFn: (item) => item.bar?.brand ?? "",
      meta: { edit: "text", canEdit, onEdit: (item, value) => save(item, "bar.brand", value) },
    },
    ...classificationColumns(catalog.data, save, canEdit, can("inventory.sections"), () => catalog.refresh()),
    { accessorKey: "category", header: "Bar Category", meta: { edit: "select", canEdit,
      editOptions: barCategories.map((entry) => ({ value: entry, label: entry })),
      onEdit: (item, value) => save(item, "legacyCategory", value) } },
    { id: "subcategory", header: "Bar Subcategory", accessorFn: (item) => item.bar?.subcategory ?? "",
      meta: { edit: "select", canEdit,
        editOptions: (item) => [{ value: "", label: "None" }, ...(barSubcategories[item.category] ?? []).map((entry) => ({ value: entry, label: entry }))],
        onEdit: (item, value) => save(item, "bar.subcategory", value) } },
    {
      id: "tier",
      header: "Tier",
      accessorFn: (item) => barTierLabel(item.tier) || "—",
      meta: { edit: "select", canEdit, editValue: (item) => item.tier,
        editOptions: [{ value: "", label: "None" }, ...barTierSchema.options.map((tier) => ({ value: tier, label: barTierLabels[tier] }))],
        onEdit: (item, value) => save(item, "tier", value) },
    },
    {
      id: "container",
      header: "Container",
      accessorFn: (item) =>
        [
          item.bar?.container ? barContainerLabels[item.bar.container] : "",
          item.consumable?.eachSize
            ? `${Number(item.consumable.eachSize.quantity)} ${unitLabel(item.consumable.eachSize.unit)}`
            : "",
        ]
          .filter(Boolean)
          .join(" ") || "—",
      // The container is edited here; its size is part of "Bought as" on the item page.
      meta: { edit: "select", canEdit, editValue: (item) => item.bar?.container ?? "",
        editDisplay: (item) => [
          item.bar?.container ? barContainerLabels[item.bar.container] : "",
          item.consumable?.eachSize ? `${Number(item.consumable.eachSize.quantity)} ${unitLabel(item.consumable.eachSize.unit)}` : "",
        ].filter(Boolean).join(" "),
        editOptions: [{ value: "", label: "None" }, ...(Object.keys(barContainerLabels) as (keyof typeof barContainerLabels)[])
          .map((container) => ({ value: container, label: barContainerLabels[container] }))],
        onEdit: (item, value) => save(item, "bar.container", value) },
      cell: ({ row }) => {
        const item = row.original;
        const size = item.consumable?.eachSize
          ? `${Number(item.consumable.eachSize.quantity)} ${unitLabel(item.consumable.eachSize.unit)}`
          : "";
        if (!item.bar?.container) return size || "—";
        return joined([<LabelT id="labels.bar-container" value={item.bar.container}>{barContainerLabels[item.bar.container]}</LabelT>, size], " ");
      },
    },
    ...purchaseColumns(save, canEdit),
    {
      id: "distributor",
      header: "Distributor",
      accessorFn: (item) => item.consumable?.preferredVendor || "—",
      meta: { edit: "text", canEdit, editValue: (item) => item.consumable?.preferredVendor ?? "",
        onEdit: (item, value) => save(item, "consumable.preferredVendor", value) },
    },
    {
      id: "cost",
      header: "Unit Cost",
      accessorFn: (item) =>
        item.consumable?.costHidden
          ? "Hidden"
          : centsLabel(item.consumable?.unitCostCents ?? null),
      meta: { fieldGroup: "internal_cost", csv: costCsv },
    },
    {
      id: "onHand",
      header: "On Hand",
      accessorFn: (item) => item.totalQuantity,
      sortFn: "basic",
      cell: (c) => (
        <>
          {quantityLabel(c.row.original.totalQuantity, c.row.original.unit)}
          {c.row.original.belowPar && (
            <span className="badge warning"><T id="inventory-lists.bar-list.below-par">Below Par</T></span>
          )}
        </>
      ),
      // The registry's On hand, so the Columns list offers it once.
      meta: { field: { source: "inventory", key: "totalQuantity" } },
    },
    // Par and the stock state, as on the Inventory tab.
    {
      id: "par",
      header: "Par",
      accessorFn: (item) => item.consumable?.parLevel ?? "",
      meta: { edit: "number", canEdit, onEdit: (item, value) => save(item, "consumable.parLevel", value) },
    },
    {
      id: "stock",
      header: "Stock",
      accessorFn: (item) => stockLabel(stockState(item)),
      cell: ({ row }) => <StockPill state={stockState(row.original)} />,
    },
    { id: "storage", header: "Location", accessorFn: locationOf, meta: { defaultHidden: true } },
  ];
  // Bulk: Change Location, Set tier.
  const [bulkError, setBulkError] = useState("");
  const setTiers = async (ids: string[], clear: () => void, value: string) => {
    setBulkError("");
    const failed: string[] = [];
    for (const id of ids) {
      const item = data.find((row) => row.id === id);
      if (!item) continue;
      try { await inventoryApi.inline(item.id, "tier", value, item.updatedAt); }
      catch (cause) { failed.push(`${item.name} (${(cause as Error).message})`); }
    }
    if (failed.length) setBulkError(failed.join(", "));
    clear();
    items.reload();
  };
  return (
    <>
      <InventoryHeading tab="bar">
        <LayoutItem id="inventory-lists.start-count" name="Start Count"><Allowed action="inventory.count">
          <StartCount />
        </Allowed></LayoutItem>
        <Allowed action="inventory.write">
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="inventory-lists.bar-list.new-bar-item">New Bar Item</T>
          </Button>
        </Allowed>
      </InventoryHeading>
      {bulkError && <ErrorText message={<T id="inventory-lists.bar-list.not-changed" values={{ names: bulkError }}>{"Not changed: {names}"}</T>} />}
      <PageGrid pageKey="inventory.bar">
        <Block id="photos" name="Photos" h={photosBlock.h} fold={false} fit><PhotosCard area="bar" /></Block>
        <Block id="list" name="List" h={24}>
          <FilterBar table="inventory-lists.bar-list" state={filters}>
            {/* the name search is a fixed-width pill too, so the
                filters take as little of the row as they can. */}
            <FilterItem id="search" name="Search">
              <SearchInput className="filter-search-pill"
                value={search}
                onChange={setSearch}
                placeholder={searchNameOrBrandPlaceholder} copyId="inventory-lists.bar-list.search-name-or-brand.placeholder"
              />
            </FilterItem>
            <FilterItem id="inventory-category" name="Inventory Category" keys={["categoryId"]}>
              <InventoryCategoryFilter kind="bar" categoryId={categoryId} typeId={typeId} onCategory={setCategoryId} onType={setTypeId} />
            </FilterItem>
            <FilterItem id="inventory-type" name="Inventory Type" keys={["typeId"]}>
              <InventoryTypeFilter kind="bar" categoryId={categoryId} typeId={typeId} onType={setTypeId} />
            </FilterItem>
            <FilterItem id="category" name="Category">
              <MultiFilter label="Category" options={barCategories.map((option) => ({ value: option, label: option }))} value={category}
                onChange={(next) => {
                  setCategory(next);
                  const kept = subcategoriesOf(next).map((option) => option.value);
                  if (subcategory.some((option) => !kept.includes(option))) setSubcategory(subcategory.filter((option) => kept.includes(option)));
                }} />
            </FilterItem>
            <FilterItem id="subcategory" name="Subcategory">
              <MultiFilter label="Subcategory" options={subcategoriesOf(category)} value={subcategory} onChange={setSubcategory} />
            </FilterItem>
            <FilterItem id="tier" name="Tier">
              <MultiFilter label="Tier" options={barTierSchema.options.map((option) => ({ value: option, label: barTierLabels[option] }))} value={tier} onChange={setTier} />
            </FilterItem>
            {/* a text filter is a fixed-width search pill. */}
            <FilterItem id="distributor" name="Distributor">
              <SearchInput className="filter-search-pill" value={distributor} onChange={setDistributor}
                placeholder={distributorPlaceholder} copyId="inventory-lists.bar-list.distributor.placeholder" />
            </FilterItem>
            <FilterItem id="below-par" name="Below Par Only" keys={["belowPar"]}>
              <label className="checkbox-filter">
                <RoundCheck
                  checked={belowPar}
                  onChange={(e) => setBelowPar(e.target.checked)}
                />
                <T id="inventory-lists.bar-list.below-par-only">Below Par Only</T>
              </label>
            </FilterItem>
            <span className="result-count">
              {items.hasMore ? <T id="inventory-lists.bar-list.bar-items" values={{ dataCount: data.length }}>{"{dataCount}+ bar items"}</T> : <Plural id="inventory-lists.bar-list.bar-items-2" count={data.length} values={{ dataCount: data.length }} one="{dataCount} bar item" other="{dataCount} bar items" />}
            </span>
          </FilterBar>
          {items.error ? (
            <ErrorText message={items.error} />
          ) : (
          <DataTable loading={!items.data} search={false} copyKey="inventory-lists.bar-list"
            empty={{
              title: <T id="inventory-lists.bar-list.empty">No bar items yet.</T>,
              icon: Wine,
              action: { label: <T id="inventory-lists.bar-list.new-bar-item">New Bar Item</T>, onClick: () => setCreate(true), allowed: "inventory.write" },
            }}
            selection={{
              rowId: (row) => row.id,
              ...deletable,
              actions: can("inventory.write")
                ? (ids, clear, fail) => <>
                  <ChangeLocation kind="location" items={data} ids={ids} fail={fail}
                    onMoved={(skipped) => { setBulkError(skipped); clear(); items.reload(); }} />
                  <SelectionDropdown icon={Layers} label={<T id="inventory-lists.bar-list.set-tier">Set Tier</T>}
                    options={barTierSchema.options.map((option) => ({ value: option, label: barTierLabels[option] }))}
                    onChoose={(next) => void setTiers(ids, clear, next)} />
                </>
                : undefined,
            }}
            data={data}
            columns={columns}
            onRow={(item) => navigate(`/inventory/${item.id}`)}
            phoneCard={(item, shows) => <StockCard item={item} shows={shows} icon={Wine} onHand="onHand"
              category={cardCategory(item, catalog.data, shows, "category")} location={locationOf(item)} />}
            label={<T id="inventory-lists.bar-list.bar-items-3">bar items</T>} labelOne={<T id="inventory-lists.bar-list.bar-items-3-one">bar item</T>}
            exportName="bar"
            exportAll={items.loadAll}
            paging={items}
          />
          )}
        </Block>
      </PageGrid>
      {create && (
        <ItemForm
          preset={{ kind: "consumable", subtype: "bar" }}
          onClose={() => setCreate(false)}
          onSaved={() => items.reload()}
        />
      )}
    </>
  );
}
