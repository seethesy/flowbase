import { useId, useRef, useState, type ReactNode } from "react";
import { ArchiveRestore, Plus } from "lucide-react";
import { classificationKind, type InventoryItem } from "../../../shared/inventory";
import { nameKey, type QuickItemList } from "../../../shared/quick-item";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { AddField, created, ErrorText, FormDrawer, FormField, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { allPages, inventoryApi } from "../../services/core";
import { inventoryCategoriesApi } from "../../services/inventory-categories";
import { UnitSelect } from "./inventory-item-form-parts";
import "./item-picker.css";

// The field that picks an item on a recipe: an ingredient on its line (the
// kitchen list) or an item among its associated items (the master list).
// Typing filters the list. When nothing has exactly the typed name, the list
// ends with Add "saffron", which opens a small form over the recipe; a name an
// archived item has offers that one, with Restore. Either way the item is
// picked where it was typed and the keyboard goes on to its quantity.

const ADD = "add-item";
const RESTORE = "restore-item";

// Whether the viewer may add to a list, and restore an item of it.
function useItemRights(list: QuickItemList) {
  const { can } = usePermissions();
  const mayWrite = (of: InventoryItem["list"]) => can(of === "kitchen" ? "recipes.write" : "inventory.write");
  return {
    mayAdd: mayWrite(list),
    mayRestore: (item: InventoryItem) => mayWrite(item.list) && (item.kind === "consumable" || can("rentals.apply_directly")),
  };
}

// What an item is called in its list: a Master item by its Item, without the
// Subitem.
const calledIn = (list: QuickItemList, item: InventoryItem) => (list === "master" ? item.item || item.name : item.name);

export function ItemPicker({ list, value, options, onPick, onAdded, quantity, label, placeholder, invalid }: {
  list: QuickItemList;
  value: string;
  options: DropdownOption[];
  onPick: (value: string) => void;
  // An item just added or restored, to pick where it was typed.
  onAdded: (item: InventoryItem) => void;
  // The quantity beside the field, where the keyboard goes next.
  quantity: () => HTMLElement | null | undefined;
  label?: string;
  placeholder?: ReactNode;
  invalid?: boolean;
}) {
  const { mayAdd, mayRestore } = useItemRights(list);
  const [typed, setTyped] = useState("");
  const [opened, setOpened] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState("");
  const name = typed.trim().replace(/\s+/g, " ");
  const onList = options.some((option) => nameKey(option.text ?? "") === nameKey(name));
  // Loaded once the list is opened: until then nobody can have typed a name.
  const archived = useResource(["inventory-items", "archived", list],
    () => allPages((cursor) => inventoryApi.list({ archived: true, ...(list === "master" ? { list } : { kind: "consumable" }) }, cursor)),
    { reference: true, enabled: opened && mayAdd });
  const asked = Boolean(name) && !onList && mayAdd && !archived.loading;
  const old = asked ? archived.data?.find((item) => nameKey(calledIn(list, item)) === nameKey(name) && mayRestore(item)) : undefined;
  const last: DropdownOption[] = !asked ? [] : old ? [{
    value: RESTORE,
    text: name,
    divider: options.length > 0,
    label: <span className="item-picker__add"><ArchiveRestore size={14} aria-hidden />
      <T id="item-picker.restore" values={{ name: calledIn(list, old) }}>{"Restore {name} (archived)"}</T></span>,
  }] : [{
    value: ADD,
    text: name,
    divider: options.length > 0,
    label: <span className="item-picker__add"><Plus size={14} aria-hidden /><T id="item-picker.add" values={{ name }}>{"Add “{name}”"}</T></span>,
  }];
  const added = (item: InventoryItem) => {
    // Every list that picks or shows items has it at once.
    void queryClient.invalidateQueries({ queryKey: ["inventory-items"] });
    if (list === "master") void queryClient.invalidateQueries({ queryKey: ["master-item-lookup"] });
    onAdded(item);
  };
  const restore = async (item: InventoryItem) => {
    try {
      added(await inventoryApi.setArchived(item.id, false));
      quantity()?.focus();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return <>
    <Dropdown searchable aria-label={label} aria-invalid={invalid} value={value} placeholder={placeholder}
      options={[...options, ...last]} onQueryChange={setTyped} onOpenChange={(open) => { if (open) setOpened(true); }}
      onValueChange={(next) => {
        setError("");
        if (next === ADD) setAdding(name);
        else if (next === RESTORE) { if (old) void restore(old); }
        else onPick(next);
      }} />
    <ErrorText message={error} />
    {adding !== null && <QuickItemForm list={list} name={adding} quantity={quantity} onAdded={added} onClose={() => setAdding(null)} />}
  </>;
}

// The small form: the name as typed, how it is bought and its category.
function QuickItemForm({ list, name: typed, quantity, onAdded, onClose }: {
  list: QuickItemList;
  name: string;
  quantity: () => HTMLElement | null | undefined;
  onAdded: (item: InventoryItem) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(typed);
  const [purchaseUnit, setPurchaseUnit] = useState("each");
  const [categoryId, setCategoryId] = useState("");
  const [error, setError] = useState("");
  const saved = useRef(false);
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  const kind = classificationKind({ kind: "consumable", subtype: list === "kitchen" ? "ingredient" : "supply" });
  const categories = (catalog.data?.categories ?? []).filter((entry) => entry.kind === kind);
  const required = useRequiredFields({ name: Boolean(name.trim()) });
  const missing = required.shows("name");
  const save = async () => {
    if (!required.attempt()) return document.getElementById(id)?.focus();
    setError("");
    try {
      const item = await inventoryApi.quickAdd({ list, name, categoryId: categoryId || null, purchaseUnit: purchaseUnit as InventoryItem["unit"] });
      return created({
        lead: <T id="item-picker.added">Added to Inventory</T>,
        name: item.name,
        id: item.id,
        done: () => { saved.current = true; onAdded(item); onClose(); },
      });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  // The recipe's form is around this one in React's tree: its submit and its
  // typing are this form's own.
  const own = (event: { stopPropagation: () => void }) => event.stopPropagation();
  return (
    <span onSubmit={own} onInput={own} onChange={own}>
      <FormDrawer
        add
        onClose={onClose}
        returnFocus={() => (saved.current ? quantity() : null)}
        title={list === "kitchen" ? <T id="item-picker.new-ingredient">New Ingredient</T> : <T id="item-picker.new-supply">New Supply</T>}
        onSubmit={save}
        error={error}
        footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
        saveLabel={list === "kitchen" ? <T id="item-picker.create-ingredient">Create Ingredient</T> : <T id="item-picker.create-supply">Create Supply</T>}
        cancelLabel={<T id="item-picker.cancel">Cancel</T>}
      >
        <RequiredGroup>
          <AddField label={<T id="item-picker.name">Name</T>} htmlFor={id} required errorId={`${id}-error`}
            error={missing ? <T id="item-picker.name-missing">{"Enter the item's name."}</T> : undefined}>
            <input id={id} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} autoFocus aria-required="true"
              aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-error` : undefined} />
          </AddField>
          <UnitSelect label={<T id="item-picker.purchase-unit">Purchase Unit</T>} value={purchaseUnit} onChange={setPurchaseUnit} />
        </RequiredGroup>
        <OptionalGroup>
          <FormField label={<T id="item-picker.category">Category</T>}>
            <Dropdown value={categoryId} onValueChange={setCategoryId}
              options={[{ value: "", text: "None", label: <T id="item-picker.no-category">None</T> }, ...categories.map((entry) => ({ value: entry.id, label: entry.name }))]} />
          </FormField>
        </OptionalGroup>
      </FormDrawer>
    </span>
  );
}
