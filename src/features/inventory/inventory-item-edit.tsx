import type { Dispatch, ReactNode, SetStateAction } from "react";
import { barCategories, ratioBasisLabels, ratioBasisSchema, type InventoryItem, type Section as StockSection } from "../../../shared/inventory";
import { unitLabel, unitSchema } from "../../../shared/units";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T, LabelT } from "../../app/copy";
import { FormField, Section } from "../../components/shared";
import { useRecordEdit } from "../../components/shared/record-edit";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { allPages, inventoryApi, inventoryChangesApi, sectionsApi } from "../../services/core";
import { useBusinessSettings } from "../../services/settings";
import { vendorsApi } from "../../services/vendors";
import { CatalogIncludes } from "./inventory-includes";
import { ItemClassificationSection } from "./inventory-item-classification";
import { ItemConsumableSection } from "./inventory-item-consumable";
import { FieldInput, type ItemFieldsProps } from "./inventory-item-form-parts";
import { buildItemInput, initialItemFields, type FieldName, type ItemFormState } from "./inventory-item-input";
import { ItemRentalSection } from "./inventory-item-rental";
import { ItemServiceSection } from "./inventory-item-service";

// The inventory item page's Edit mode: Edit turns the page into its
// own form, following the page layout like the client, venue and vendor pages.
// The fields the item's field card shows (name, code, category,
// group, unit, description, and any other registry field placed in a card)
// are inputs in the box that shows them; the kind-specific details (rental,
// service, consumable) are inputs in their own sections. A non-Admin's change
// to a Master item is submitted for approval instead of saved, as the edit
// drawer did.

// Everything the item form edits; who saves it adds the rest at save time.
export type ItemDraft = Omit<ItemFormState, "allergens" | "rentalCostsVisible" | "costHidden">;

export const itemDraftOf = (item: InventoryItem): ItemDraft => ({
  kind: item.kind,
  subtype: item.subtype ?? "equipment",
  fields: initialItemFields(item),
  categoryId: item.categoryId ?? "",
  typeId: item.typeId ?? "",
  active: item.active,
  quoted: item.service?.pricedByQuote ?? false,
  includes:
    item.service?.includes ??
    item.rental?.components.map((line) => ({ ...line, basis: "per_event" as const })) ??
    [],
  addons: item.service?.addons ?? [],
  housePick: item.bar?.housePick ?? false,
});

export const itemDraftProblem = (draft: ItemDraft) => (draft.fields.name.trim() ? null : "Name is required.");

// Whether this user's save of the item goes to the Admin for approval.
export function useItemNeedsApproval(item: { kind: InventoryItem["kind"] } | undefined) {
  const { can } = usePermissions();
  return Boolean(item) && item!.kind !== "consumable" && !can("rentals.apply_directly");
}

export function useItemEdit({
  item,
  onSaved,
  onSubmitted,
}: {
  item: InventoryItem | undefined;
  onSaved: (item: InventoryItem) => void;
  // The change went to the Admin for approval; the item is unchanged.
  onSubmitted: () => void;
}) {
  const { actor, can } = usePermissions();
  return useRecordEdit({
    record: item,
    draftOf: itemDraftOf,
    load: inventoryApi.get,
    onSaved,
    what: "item",
    save: async (record, draft) => {
      const payload = buildItemInput({
        ...draft,
        allergens: record.consumable?.allergens ?? [],
        rentalCostsVisible: actor !== null && canSeeRentalCosts(actor),
        costHidden: record.consumable?.costHidden ?? false,
      });
      if (draft.kind !== "consumable" && !can("rentals.apply_directly")) {
        if (!actor || !can("inventory.changes.request")) throw new Error("Your role can't propose Master inventory changes.");
        await inventoryChangesApi.submit([{ type: "replace", itemId: record.id, item: payload }]);
        onSubmitted();
        return record;
      }
      return inventoryApi.update(record.id, { ...payload, updatedAt: record.updatedAt });
    },
  });
}

// The draft's text fields as the item form's sections take them.
export function itemFormOf(draft: ItemDraft, setDraft: Dispatch<SetStateAction<ItemDraft | null>>): ItemFieldsProps {
  const setFields: ItemFieldsProps["setFields"] = (change) =>
    setDraft((current) =>
      current ? { ...current, fields: typeof change === "function" ? change(current.fields) : change } : current,
    );
  return {
    fields: draft.fields,
    set: (key: FieldName) => (value: string) => setFields((fields) => ({ ...fields, [key]: value })),
    setFields,
  };
}

// The page's inputs by registry field key, for the field boxes.
// Calculated values (stock, below par, last updated) and the kind, which
// doesn't change, show as values.
export function itemFieldInputs(draft: ItemDraft, form: ItemFieldsProps): Partial<Record<string, ReactNode | null>> {
  const { fields, set } = form;
  const text = (key: FieldName, label: string) => (
    <input aria-label={label} value={fields[key]} onChange={(event) => set(key)(event.target.value)} />
  );
  const isBar = draft.kind === "consumable" && draft.subtype === "bar";
  return {
    name: draft.kind === "consumable" && draft.subtype !== "supply" ? text("name", "Item") : <input aria-label="Name" value={[fields.item.trim(), fields.subitem.trim()].filter(Boolean).join(" – ")} readOnly />,
    item: text("item", "Item"),
    subitem: text("subitem", "Subitem"),
    code: text("code", "Code"),
    // Outside Bar the old free-text category is no longer edited; it
    // follows the item's Category.
    category: isBar ? (
      <Dropdown aria-label="Bar category" variant="field" value={fields.category}
        options={[{ value: "", label: "Pick one" }, ...barCategories.map((option) => ({ value: option, label: option }))]}
        onValueChange={set("category")} />
    ) : null,
    group: text("group", "Group"),
    description: <textarea aria-label="Description" rows={2} value={fields.description} onChange={(event) => set("description")(event.target.value)} />,
    unit: draft.kind === "service" ? null : (
      <Dropdown aria-label="Stock unit" variant="field" value={fields.unit}
        options={unitSchema.options.map((unit) => ({ value: unit, label: unitLabel(unit) }))}
        onValueChange={set("unit")} />
    ),
    color: text("color", "Color"),
    tier: isBar ? null : text("tier", "Tier"),
    kind: null,
    subtype: null,
    subcategory: null,
    active: null,
    totalQuantity: null,
    belowPar: null,
    updatedAt: null,
  };
}

// Vendors for sub-rentals and preferred vendors: active ones, plus
// the item's own even when archived.
function useVendorOptions(fields: ItemDraft["fields"]) {
  const vendors = useResource(["vendors", "options"], () => allPages((cursor) => vendorsApi.list({}, cursor)), { reference: true });
  return (vendors.data ?? []).filter(
    (vendor) => vendor.id === fields.rentalVendorId || vendor.id === fields.preferredVendorId || !vendor.archivedAt,
  );
}

// The rest of the item's details in Edit mode, under its field card: kind and
// classification, ratio, and the rental's or service's details.
export function ItemEditDetails({
  item,
  draft,
  setDraft,
}: {
  item: InventoryItem;
  draft: ItemDraft;
  setDraft: Dispatch<SetStateAction<ItemDraft | null>>;
}) {
  const { actor } = usePermissions();
  const form = itemFormOf(draft, setDraft);
  const { fields, set } = form;
  const vendorOptions = useVendorOptions(fields);
  const needsApproval = useItemNeedsApproval(item);
  const settings = useBusinessSettings();
  const update = <K extends keyof ItemDraft>(key: K) => (value: ItemDraft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const defaultRatio = settings.defaults.ratioDefaults.find(
    (row) => row.category.toLowerCase() === fields.category.trim().toLowerCase(),
  );
  return (
    <Section title={<T id="inventory-detail.item-edit.more-details">More details</T>}>
      {needsApproval && (
        <p className="settings-hint"><T id="inventory-detail.item-edit.submitted-for-approval">Saving submits your changes for Admin approval.</T></p>
      )}
      <ItemClassificationSection
        form={form}
        editing
        preset={false}
        inPage
        shows={() => false}
        kind={draft.kind}
        setKind={update("kind")}
        subtype={draft.subtype}
        setSubtype={update("subtype")}
        categoryId={draft.categoryId}
        setCategoryId={update("categoryId")}
        typeId={draft.typeId}
        setTypeId={update("typeId")}
        housePick={draft.housePick}
        setHousePick={update("housePick")}
      />
      <div className="form-grid">
        <FormField
          label={<T id="inventory-item-form.item-form-fields.ratio">Ratio</T>}
          hint={
            defaultRatio
              ? <T id="inventory-item-form.item-form-fields.leave-empty-to-use-category" values={{ quantity: defaultRatio.quantity, ratioBasisLabels: <LabelT id="labels.ratio-basis" value={defaultRatio.basis}>{ratioBasisLabels[defaultRatio.basis]}</LabelT> }}>{"Leave empty to use category default: {quantity} {ratioBasisLabels}"}</T>
              : <T id="inventory-item-form.item-form-fields.e-g-2-per-guest">e.g. 2 per guest; leave empty for category default</T>
          }
        >
          <FieldInput form={form} name="ratioQuantity" type="number" />
        </FormField>
        <FormField label={<T id="inventory-item-form.item-form-fields.ratio-basis">Ratio basis</T>}>
          <Dropdown value={fields.ratioBasis} onChange={(event) => set("ratioBasis")(event.target.value)}>
            {ratioBasisSchema.options.map((basis) => (
              <option key={basis} value={basis}>{ratioBasisLabels[basis]}</option>
            ))}
          </Dropdown>
        </FormField>
      </div>
      {draft.kind === "rental" && (
        <ItemRentalSection
          form={form}
          priceNeedsApproval={needsApproval}
          rentalCostsVisible={actor !== null && canSeeRentalCosts(actor)}
          vendorOptions={vendorOptions}
        />
      )}
      {draft.kind === "service" && (
        <ItemServiceSection form={form} quoted={draft.quoted} setQuoted={update("quoted")} addons={draft.addons} setAddons={update("addons")} />
      )}
      {(draft.kind === "service" || (draft.kind === "rental" && draft.subtype === "decor")) && (
        <CatalogIncludes itemId={item.id} service={draft.kind === "service"} value={draft.includes} onChange={update("includes")} />
      )}
      <label className="checkbox-filter">
        <RoundCheck checked={draft.active} onChange={(event) => update("active")(event.target.checked)} />
        <T id="inventory-item-form.item-form-fields.active">Active</T>
      </label>
    </Section>
  );
}

// A consumable's purchasing details in Edit mode, in the Purchasing section.
export function ItemPurchasingEdit({
  item,
  draft,
  setDraft,
  action,
}: {
  item: InventoryItem;
  draft: ItemDraft;
  setDraft: Dispatch<SetStateAction<ItemDraft | null>>;
  // The card's Cancel and Save (card edit).
  action?: ReactNode;
}) {
  const form = itemFormOf(draft, setDraft);
  const vendorOptions = useVendorOptions(draft.fields);
  // Ingredients are kept in kitchen storage, everything else at a location
  const storageKind = draft.subtype === "ingredient" ? "storage" : "location";
  const storage = useResource(
    ["sections", { kind: storageKind }],
    () => sectionsApi.list({ kind: storageKind }) as Promise<StockSection[]>,
    { reference: true },
  );
  return (
    <Section title={<T id="inventory-detail.inventory-detail.purchasing">Purchasing</T>} action={action}>
      <ItemConsumableSection
        form={form}
        subtype={draft.subtype}
        costHidden={item.consumable?.costHidden ?? false}
        vendorOptions={vendorOptions}
        storage={storage.data ?? []}
      />
    </Section>
  );
}
