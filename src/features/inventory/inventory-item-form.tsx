/* eslint complexity: ["error", 80] -- a flat list of fields, each shown for some kinds of item. */
import { Dropdown } from "../../components/ui/Dropdown";
import { useState } from "react";
import {
  ratioBasisLabels,
  ratioBasisSchema,
  type InventoryItem,
  type ItemKind,
  type Section as StockSection,
} from "../../../shared/inventory";
import { allPages, inventoryApi, inventoryChangesApi, sectionsApi } from "../../services/core";
import { StaleReload, isStale } from "../../components/stale-reload";
import { vendorsApi } from "../../services/vendors";
import { useResource } from "../../app/useResource";
import { AddField, created, FormField, ErrorText, FormDrawer, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { scalesWithGuests } from "../../../shared/inventory-requirements";
import { useShownFields } from "../../app/live-edit/field-card";
import { useBusinessSettings } from "../../services/settings";
import { usePermissions } from "../../app/permissions";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { CatalogIncludes } from "./inventory-includes";
import { RoundCheck } from "../../components/ui/round-check";
import { T, LabelT } from "../../app/copy";
import { buildItemInput, initialItemFields, type FieldName, type ItemFields } from "./inventory-item-input";
import { FieldInput, type ItemFieldsProps } from "./inventory-item-form-parts";
import { ItemClassificationSection } from "./inventory-item-classification";
import { ItemRentalSection } from "./inventory-item-rental";
import { ItemServiceSection } from "./inventory-item-service";
import { ItemConsumableSection } from "./inventory-item-consumable";

type ItemFormProps = {
  item?: InventoryItem;
  // The Bar and Kitchen lists' New bar item and New ingredient.
  preset?: { kind: "consumable"; subtype: "bar" | "ingredient" };
  onClose: () => void;
  onSaved: (item: InventoryItem) => void;
  // onSaved opens the new item's page, so the toast has no Open.
  opensPage?: boolean;
};

// Edits reload the current version when the save was made from a stale copy
export function ItemForm(props: ItemFormProps) {
  return (
    <StaleReload
      record={props.item}
      load={(id) => inventoryApi.get(id)}
      what="item"
    >
      {({ record, conflict, onStale }) => (
        <ItemFormFields
          key={record?.updatedAt ?? "new"}
          {...props}
          item={record}
          conflict={conflict}
          onStale={onStale}
        />
      )}
    </StaleReload>
  );
}

// The form's state and save. Each item kind's fields are a section component,
// and the API input is built by buildItemInput.
function ItemFormFields({
  item,
  preset,
  onClose,
  onSaved,
  opensPage = false,
  conflict,
  onStale,
}: ItemFormProps & { conflict: string; onStale: () => Promise<void> }) {
  const shownFacts = useShownFields("inventory.detail", "item-facts");
  const shows = (field: string) => !item || shownFacts(field);
  const [kind, setKind] = useState<ItemKind>(
    item?.kind ?? preset?.kind ?? "rental",
  );
  const [subtype, setSubtype] = useState(
    item?.subtype ?? preset?.subtype ?? "equipment",
  );
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? "");
  const [typeId, setTypeId] = useState(item?.typeId ?? "");
  const [fields, setFields] = useState<ItemFields>(() => initialItemFields(item));
  // The item reordered when its tier runs short.
  const [housePick, setHousePick] = useState(item?.bar?.housePick ?? false);
  // Allergens are set on dishes, not ingredients; an item keeps any it
  // already has.
  const allergens = item?.consumable?.allergens ?? [];
  const [active, setActive] = useState(item?.active ?? true);
  const [quoted, setQuoted] = useState(item?.service?.pricedByQuote ?? false);
  const [includes, setIncludes] = useState(
    item?.service?.includes ??
      item?.rental?.components.map((line) => ({
        ...line,
        basis: "per_event" as const,
      })) ??
      [],
  );
  const [addons, setAddons] = useState(item?.service?.addons ?? []);
  const { actor, can } = usePermissions();
  const rentalCostsVisible = actor !== null && canSeeRentalCosts(actor);
  const priceNeedsApproval =
    Boolean(item) && !can("rentals.apply_directly");
  // An existing item whose cost came back hidden: the user isn't FT+, so the form
  // leaves the cost alone.
  const costHidden = item?.consumable?.costHidden ?? false;
  const savedCostCents = item?.consumable?.unitCostCents ?? null;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  // Ingredients are kept in kitchen storage, everything else at a location
  const storageKind = subtype === "ingredient" ? "storage" : "location";
  const storage = useResource(
    ["sections", kind === "consumable" ? { kind: storageKind } : "none"],
    () =>
      kind === "consumable"
        ? sectionsApi.list({ kind: storageKind })
        : Promise.resolve([] as StockSection[]),
    { reference: true },
  );
  // The vendor directory, for sub-rentals and preferred vendors.
  const vendors = useResource(
    ["vendors", "options"],
    () => allPages((cursor) => vendorsApi.list({}, cursor)),
    { reference: true },
  );
  const vendorOptions = (vendors.data ?? []).filter(
    (vendor) =>
      vendor.id === fields.rentalVendorId ||
      vendor.id === fields.preferredVendorId ||
      !vendor.archivedAt,
  );
  const set = (key: FieldName) => (value: string) =>
    setFields((current) => ({ ...current, [key]: value }));
  const form: ItemFieldsProps = { fields, set, setFields };
  // Per-category ratio defaults.
  const settings = useBusinessSettings();
  const defaultRatio = settings.defaults.ratioDefaults.find(
    (row) =>
      row.category.toLowerCase() === fields.category.trim().toLowerCase(),
  );
  // A Master inventory item is named by Item (and Subitem); a bar item or an
  // ingredient by Name.
  const master = !preset && !(kind === "consumable" && subtype !== "supply");
  const required = useRequiredFields({ name: Boolean((master ? fields.item : fields.name).trim()) });
  const nameMissing = required.shows("name");
  const needsApproval = kind !== "consumable" && !can("rentals.apply_directly");
  const formKind = preset?.subtype ?? "item";
  const save = async () => {
    if (!required.attempt()) return document.getElementById("new-item-name")?.focus();
    // A ratio typed before the item became a kind without one isn't kept.
    const sent = !item && !scalesWithGuests({ kind, subtype }) ? { ...fields, ratioQuantity: "" } : fields;
    const payload = buildItemInput({
      kind, subtype, fields: sent, categoryId, typeId, active, quoted, includes,
      addons, housePick, allergens, rentalCostsVisible, costHidden, savedCostCents, barSectionId: item?.consumable?.storageSectionId,
    });
    setSaving(true);
    setError("");
    try {
      if (needsApproval) {
        if (!actor || !can("inventory.changes.request")) throw new Error("Your role can't propose Master inventory changes.");
        await inventoryChangesApi.submit(item
          ? [{ type: "replace", itemId: item.id, item: payload }]
          : [{ type: "create", item: payload }]);
        setNotice("Submitted for Admin approval. The published item is unchanged until approval.");
        return;
      }
      if (!item) {
        const made = await inventoryApi.create(payload);
        return created({
          lead: opensPage ? <T id="inventory.new-item.item-created">Item created</T> : <T id="inventory.new-item.item-added">Item added</T>,
          name: made.name,
          href: opensPage ? undefined : `/inventory/${made.id}`,
          id: made.id,
          done: () => { onSaved(made); onClose(); },
        });
      }
      onSaved(await inventoryApi.update(item.id, { ...payload, updatedAt: item.updatedAt }));
      onClose();
    } catch (e) {
      if (item && isStale(e)) {
        await onStale();
        return;
      }
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const titles = {
    item: <T id="inventory-item-form.item-form-fields.new-item">New Item</T>,
    bar: <T id="inventory-item-form.new-item.new-bar-item">New Bar Item</T>,
    ingredient: <T id="inventory-item-form.new-item.new-ingredient">New Ingredient</T>,
  };
  const creates = {
    item: <T id="inventory-item-form.new-item.create-item">Create Item</T>,
    bar: <T id="inventory-item-form.new-item.create-bar-item">Create Bar Item</T>,
    ingredient: <T id="inventory-item-form.new-item.create-ingredient">Create Ingredient</T>,
  };
  // New item is an add form: Item (or Name) in the Required box, then the
  // rest most used first, prices and costs after Description. Ratio and
  // Ratio basis show only for items the Pull List scales by guest count; an
  // item that has a ratio keeps it.
  return (
    <FormDrawer
      add={!item}
      onClose={onClose}
      title={item ? <T id="inventory-item-form.item-form-fields.edit-item">Edit Item</T> : titles[formKind]}
      wide
      onSubmit={save}
      before={<ErrorText message={conflict} />}
      error={error}
      saving={saving}
      footerNote={item ? undefined : <RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={needsApproval ? <T id="inventory-item-form.item-form-fields.submit-for-approval">Submit for Approval</T>
        : item ? <T id="inventory-item-form.item-form-fields.save-item">Save Item</T> : creates[formKind]}
      cancelLabel={<T id="inventory-item-form.item-form-fields.cancel">Cancel</T>}
    >
      {notice && <p role="status" className="success-message">{notice}</p>}
      <RequiredGroup>
        <AddField label={master ? <T id="inventory-item-form.new-item.item">Item</T> : <T id="inventory-item-form.new-item.name">Name</T>}
          htmlFor="new-item-name" required errorId="new-item-name-error"
          error={nameMissing ? <T id="inventory-item-form.new-item.name-missing">{"Enter the item's name."}</T> : undefined}>
          <input
            id="new-item-name"
            value={master ? fields.item : fields.name}
            onChange={(e) => {
              const value = e.target.value;
              if (master)
                setFields((current) => ({ ...current, item: value, name: [value.trim(), current.subitem.trim()].filter(Boolean).join(" – ") }));
              else set("name")(value);
            }}
            autoFocus
            aria-required="true"
            aria-invalid={nameMissing || undefined}
            aria-describedby={nameMissing ? "new-item-name-error" : undefined}
          />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length} />}
      <OptionalGroup>
      <ItemClassificationSection
        form={form}
        editing={Boolean(item)}
        preset={Boolean(preset)}
        shows={shows}
        kind={kind}
        setKind={setKind}
        subtype={subtype}
        setSubtype={setSubtype}
        categoryId={categoryId}
        setCategoryId={setCategoryId}
        typeId={typeId}
        setTypeId={setTypeId}
        housePick={housePick}
        setHousePick={setHousePick}
      />
      {shows("description") && (<FormField label={<T id="inventory-item-form.item-form-fields.description">Description</T>}>
        <textarea
          rows={2}
          value={fields.description}
          onChange={(e) => set("description")(e.target.value)}
        />
      </FormField>)}
      {kind === "rental" && (
        <ItemRentalSection
          form={form}
          priceNeedsApproval={priceNeedsApproval}
          rentalCostsVisible={rentalCostsVisible}
          vendorOptions={vendorOptions}
        />
      )}
      {kind === "service" && (
        <ItemServiceSection
          form={form}
          quoted={quoted}
          setQuoted={setQuoted}
          addons={addons}
          setAddons={setAddons}
        />
      )}
      {(kind === "service" || (kind === "rental" && subtype === "decor")) && (
        <CatalogIncludes
          itemId={item?.id}
          service={kind === "service"}
          value={includes}
          onChange={setIncludes}
        />
      )}
      {kind === "consumable" && (
        <ItemConsumableSection
          form={form}
          subtype={subtype}
          costHidden={costHidden}
          savedCostCents={savedCostCents}
          vendorOptions={vendorOptions}
          storage={storage.data ?? []}
        />
      )}
      {scalesWithGuests({ kind, subtype }) && <div className="form-grid">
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
        <FormField label={<T id="inventory-item-form.item-form-fields.ratio-basis">Ratio Basis</T>}>
          <Dropdown
            value={fields.ratioBasis}
            onChange={(e) => set("ratioBasis")(e.target.value)}
          >
            {ratioBasisSchema.options.map((basis) => (
              <option key={basis} value={basis}>
                {ratioBasisLabels[basis]}
              </option>
            ))}
          </Dropdown>
        </FormField>
      </div>}
      <label className="checkbox-filter">
        <RoundCheck
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        <T id="inventory-item-form.item-form-fields.active">Active</T>
      </label>
      </OptionalGroup>
    </FormDrawer>
  );
}
