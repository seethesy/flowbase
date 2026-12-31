import { useState } from "react";
import type { InventoryItem } from "../../../shared/inventory";
import { piecesPerGuestOf } from "../../../shared/pieces";
import type { Recipe, RecipeInput } from "../../../shared/recipes";
import { listOptions } from "../../../shared/settings";
import { canSeeField } from "../../../shared/visibility";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { AddField, created, FormDrawer, FormField, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { firstProblem, type EditCheck, type EditProblem, type PageEdit } from "../../components/shared/page-edit";
import { Dropdown } from "../../components/ui/Dropdown";
import { allPages, inventoryApi, recipesApi } from "../../services/core";
import { useBusinessSettings } from "../../services/settings";
import { centsLabel } from "../inventory/inventory-labels";
import { piecesCheck, PiecesField, TagFields, type RecipeNotes, type RecipeTags } from "./recipe-form";
import { onHandLabel } from "./recipe-kind";
import "../inventory/inventory.css";

// A menu item's inputs: something served as it is (a bag of chips, a canned
// drink), so no ingredients, yield, portion or directions. New menu item is
// an add form (Name required; Description, Category, Stock, Cost each, Pieces
// per guest, Allergens and Dietary under Optional); a saved one changes in its page's Edit, where its
// notes are edited in the Notes card as on a recipe.

export type MenuItemDraft = RecipeTags & RecipeNotes & {
  name: string;
  description: string;
  category: string;
  // "" when not linked.
  stockItemId: string;
  // Dollars as typed; used while no stock item is linked.
  costEach: string;
  piecesPerGuest: string;
};

const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const toCents = (value: string) => (value.trim() === "" ? null : Math.round(Number(value) * 100));

export const menuItemDraftOf = (item: Recipe): MenuItemDraft => ({
  name: item.name,
  description: item.description,
  category: item.category,
  stockItemId: item.stock?.itemId ?? "",
  costEach: item.stock ? "" : dollars(item.costEachCents),
  piecesPerGuest: String(item.piecesPerGuest ?? ""),
  allergens: item.allergens,
  allergenNote: item.allergenNote,
  dietaryTags: item.dietaryTags,
  finishingNote: item.finishingNote,
  beoNote: item.beoNote,
});

export const menuItemChecks: EditCheck<MenuItemDraft>[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => !draft.stockItemId && draft.costEach.trim() !== "" && !(Number(draft.costEach) >= 0) &&
    { field: "costEach", message: "Cost each: enter an amount of $0 or more." },
  piecesCheck,
];

// The draft as the recipe API takes it. A saved menu item keeps its
// subcategory, other categories and Active as they are; the cost each is sent
// only by those who see costs, and only while nothing is linked.
export function menuItemInputOf(draft: MenuItemDraft, item: Recipe | undefined, showCost: boolean): RecipeInput {
  return {
    kind: "menu_item",
    name: draft.name,
    category: draft.category,
    subcategory: item?.subcategory ?? "",
    otherCategories: item?.otherCategories ?? [],
    description: draft.description,
    active: item?.active ?? true,
    finishingNote: draft.finishingNote,
    beoNote: draft.beoNote,
    allergens: draft.allergens,
    allergenNote: draft.allergenNote,
    dietaryTags: draft.dietaryTags,
    piecesPerGuest: piecesPerGuestOf(draft.piecesPerGuest),
    stockItemId: draft.stockItemId || null,
    ...(showCost && !draft.stockItemId && { costEachCents: toCents(draft.costEach) }),
  };
}

export type MenuItemDraftEdit = Pick<PageEdit<MenuItemDraft>, "set" | "field"> & { draft: MenuItemDraft };

// Every stock item a menu item can link to: the live consumables (kitchen,
// bar and supplies), whatever the page size, so the search is complete.
export const useStockItems = () =>
  useResource(["inventory-items", "consumables", "all"],
    () => allPages((cursor) => inventoryApi.list({ kind: "consumable" }, cursor)), { reference: true });

function costOf(item: InventoryItem | undefined) {
  return item?.consumable?.unitCostCents ?? null;
}

// Description, Category, Stock (a search of stock items, each with what is on hand), Cost
// each (the stock item's, read-only, when one is linked; typed otherwise; only
// for those who see costs), then the allergens and dietary tags.
export function MenuItemFields({ edit, item, showCost }: { edit: MenuItemDraftEdit; item?: Recipe; showCost: boolean }) {
  const { draft, set, field } = edit;
  const settings = useBusinessSettings();
  const stockItems = useStockItems();
  const catalog = stockItems.data ?? [];
  const linked = catalog.find((entry) => entry.id === draft.stockItemId);
  // The saved link stays pickable while the list loads.
  const saved = item?.stock && !catalog.some((entry) => entry.id === item.stock?.itemId) ? item.stock : null;
  const options = [
    { value: "", text: "Not linked", label: <T id="recipes.menu-item-form.not-linked">Not linked</T> },
    ...(saved ? [{ value: saved.itemId, text: saved.name, label: <>{saved.name} · {onHandLabel(saved)}</> }] : []),
    ...catalog.map((entry) => ({
      value: entry.id,
      text: entry.name,
      label: <>{entry.name} · {onHandLabel({ itemId: entry.id, name: entry.name, onHand: entry.totalQuantity, unit: entry.unit })}</>,
    })),
  ];
  const pickStock = (id: string) => {
    const next = catalog.find((entry) => entry.id === id);
    set("stockItemId", id);
    // Unlinking starts the typed cost from the stock item's.
    if (!id && linked) set("costEach", dollars(costOf(linked)));
    if (next) set("costEach", "");
  };
  const stockCost = linked ? costOf(linked) : item?.stock && item.stock.itemId === draft.stockItemId ? item.costEachCents : null;
  return <>
    <FormField label={<T id="recipes.menu-item-form.description">Description</T>}>
      <textarea rows={2} maxLength={5000} value={draft.description} onChange={(e) => set("description", e.target.value)} />
    </FormField>
    <div className="form-grid menu-item-fields">
      <FormField label={<T id="recipes.menu-item-form.category">Category</T>}>
        <Dropdown aria-label="Category" value={draft.category} onChange={(e) => set("category", e.target.value)}>
          {listOptions(settings.lists.recipe_category, draft.category).map((option) => (
            <option key={option.label} value={option.label}>
              {option.archived ? `${option.label} (Archived)` : option.label}
            </option>
          ))}
        </Dropdown>
      </FormField>
      <FormField label={<T id="recipes.menu-item-form.stock">Stock</T>} hint={<T id="recipes.menu-item-form.stock-hint">Optional. Shows what is on hand; it reserves nothing.</T>}>
        <Dropdown searchable aria-label="Stock" value={draft.stockItemId} options={options} onValueChange={pickStock} />
      </FormField>
      {showCost && (draft.stockItemId ? (
        <FormField label={<T id="recipes.menu-item-form.cost-each">Cost Each</T>}>
          <p className="menu-item-cost" aria-label="Cost Each">
            {stockCost === null ? <T id="recipes.menu-item-form.not-costed">Not costed</T> : centsLabel(stockCost)}
            {" "}<small className="muted"><T id="recipes.menu-item-form.from-stock">From the stock item</T></small>
          </p>
        </FormField>
      ) : (
        <FormField label={<T id="recipes.menu-item-form.cost-each-dollars">Cost Each ($)</T>}>
          <input type="number" min="0" step="0.01" aria-label="Cost Each" value={draft.costEach}
            onChange={(e) => set("costEach", e.target.value)} {...field("costEach")} />
        </FormField>
      ))}
      <PiecesField value={draft.piecesPerGuest} onChange={(value) => set("piecesPerGuest", value)} field={field("piecesPerGuest")} />
    </div>
    <TagFields value={draft} onChange={(change) => {
      if (change.allergens) set("allergens", change.allergens);
      if (change.dietaryTags) set("dietaryTags", change.dietaryTags);
      if (change.allergenNote !== undefined) set("allergenNote", change.allergenNote);
    }} />
  </>;
}

// New menu item: Name in the Required box, the rest under Optional; Create
// menu item opens its page.
export function MenuItemForm({ onClose, onSaved }: { onClose: () => void; onSaved: (item: Recipe) => void }) {
  const { actor } = usePermissions();
  const showCost = actor !== null && canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  const settings = useBusinessSettings();
  const categories = listOptions(settings.lists.recipe_category).map((option) => option.label);
  const [draft, setDraft] = useState<MenuItemDraft>(() => ({
    name: "", description: "", category: categories.includes("Additional items") ? "Additional items" : (categories[0] ?? ""),
    stockItemId: "", costEach: "", piecesPerGuest: "", allergens: [], allergenNote: "", dietaryTags: [], finishingNote: "", beoNote: "",
  }));
  const [problem, setProblem] = useState<EditProblem | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const required = useRequiredFields({ name: Boolean(draft.name.trim()) });
  const nameMissing = required.shows("name");
  const edit: MenuItemDraftEdit = {
    draft,
    set: (key, value) => setDraft((current) => ({ ...current, [key]: value })),
    field: (key, isRequired = false) => ({
      "data-edit-field": key,
      ...(problem?.field === key && { "aria-invalid": true }),
      ...(isRequired && { "aria-required": true }),
    }),
  };
  const save = async () => {
    if (!required.attempt()) return document.getElementById("new-menu-item-name")?.focus();
    const found = firstProblem(draft, menuItemChecks);
    setProblem(found);
    if (found) return setError(found.message);
    setSaving(true);
    setError("");
    try {
      const saved = await recipesApi.create(menuItemInputOf(draft, undefined, showCost));
      return created({
        lead: <T id="recipes.new-menu-item.created">Menu item created</T>,
        name: saved.name,
        id: saved.id,
        done: () => {
          void queryClient.invalidateQueries({ queryKey: ["recipes"] });
          onSaved(saved);
          onClose();
        },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      add
      onClose={onClose}
      title={<T id="recipes.menu-item-form.new-menu-item">New Menu Item</T>}
      onSubmit={save}
      error={error}
      saving={saving}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="recipes.menu-item-form.create">Create Menu Item</T>}
      cancelLabel={<T id="recipes.menu-item-form.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <AddField label={<T id="recipes.menu-item-form.name">Name</T>} htmlFor="new-menu-item-name" required errorId="new-menu-item-name-error"
          error={nameMissing ? <T id="recipes.menu-item-form.name-missing">{"Enter the menu item's name."}</T> : undefined}>
          <input
            id="new-menu-item-name"
            value={draft.name}
            onChange={(e) => edit.set("name", e.target.value)}
            autoFocus
            aria-required="true"
            aria-invalid={nameMissing || undefined}
            aria-describedby={nameMissing ? "new-menu-item-name-error" : undefined}
          />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="recipes.menu-item-form.banner">Fill in Name to create the menu item.</T>
      </MissingBanner>}
      <OptionalGroup>
        <MenuItemFields edit={edit} showCost={showCost} />
      </OptionalGroup>
    </FormDrawer>
  );
}
