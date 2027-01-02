import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { classificationKind, type InventoryItem } from "../../../shared/inventory";
import {
  BULK_LIMIT_MESSAGE,
  MAX_BULK_ITEMS,
  bulkAccess,
  categoryApplies,
  classified,
  typeApplies,
  type BulkSet,
  type BulkTarget,
} from "../../../shared/inventory-bulk";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { AddField, ErrorText, FormDrawer, SelectionAction } from "../../components/shared";
import { showToast } from "../../components/shared/toast";
import { isStale } from "../../components/stale-reload";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { allPages, inventoryApi } from "../../services/core";
import { inventoryCategoriesApi } from "../../services/inventory-categories";
import { vendorsApi } from "../../services/vendors";
import "./inventory-bulk-edit.css";

// Edit in the inventory tables' selection bar: Category, Type, vendor and par of
// every selected item, in one save that changes all of them or none.

// Saves the fields on the items and says so, with an Undo that puts back each
// item's own values. Throws what the server refused.
export async function saveBulkEdit(items: InventoryItem[], set: BulkSet, reload: () => void) {
  const { changed, approvalId, requested } = await inventoryApi.bulkEdit({ items: items.map(({ id, updatedAt }) => ({ id, updatedAt })), set });
  if (!changed.length && !approvalId) {
    showToast({ text: <T id="inventory-bulk-edit.toast.unchanged">Nothing to change. These items already have those values.</T> });
    return;
  }
  const undo = async () => {
    try {
      await inventoryApi.undoBulkEdit({ items: changed, approvalId });
      showToast({ check: true, text: <T id="inventory-bulk-edit.toast.undone">Change undone</T> });
    } catch (cause) {
      showToast({ text: (cause as Error).message });
    }
    reload();
  };
  const sent = <Plural id="inventory-bulk-edit.toast.sent" count={requested} one="{count} item sent for approval" other="{count} items sent for approval" />;
  showToast({
    check: true,
    lead: changed.length ? <Plural id="inventory-bulk-edit.toast.changed" count={changed.length} one="{count} item changed" other="{count} items changed" /> : sent,
    text: changed.length && requested ? sent : undefined,
    undo: () => void undo(),
  });
}

export function EditItems({ items, ids, vendorName, fail, onSaved, reload }: {
  items: InventoryItem[];
  ids: string[];
  // What this table calls an item's vendor.
  vendorName: ReactNode;
  fail: (reason: string) => void;
  onSaved: () => void;
  reload: () => void;
}) {
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const picked = items.filter((item) => ids.includes(item.id));
  if (!picked.some((item) => bulkAccess(item, can))) return null;
  const start = () => {
    fail(picked.length > MAX_BULK_ITEMS ? BULK_LIMIT_MESSAGE : "");
    setOpen(picked.length <= MAX_BULK_ITEMS);
  };
  return <>
    <SelectionAction icon={Pencil} onClick={start}><T id="inventory-bulk-edit.edit">Edit</T></SelectionAction>
    {open && <EditItemsForm items={picked} vendorName={vendorName} onClose={() => setOpen(false)} onSaved={onSaved} reload={reload} />}
  </>;
}

// What a field does to the items: nothing until something else is picked.
const KEEP = "keep";
const CLEAR = "clear";
const SET = "set";
// A vendor typed by name, beside the directory's ids.
const NAMED = "name:";

const kindGroups: Record<string, string> = { rental: "Rentals", service: "Services", supply: "Supplies", bar: "Bar Inventory", ingredient: "Ingredients" };
const parOf = (typed: string) => {
  const par = Number(typed);
  return typed.trim() && par >= 0 && par <= 1_000_000 ? par : null;
};

function EditItemsForm({ items, vendorName, onClose, onSaved, reload }: {
  items: InventoryItem[];
  vendorName: ReactNode;
  onClose: () => void;
  onSaved: () => void;
  reload: () => void;
}) {
  const { can } = usePermissions();
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list, { reference: true });
  const vendors = useResource(["vendors", "options"], () => allPages((cursor) => vendorsApi.list({}, cursor)), { reference: true });
  const [draft, setDraft] = useState({ category: KEEP, type: KEEP, vendor: KEEP, par: KEEP, parLevel: "" });
  const change = (next: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...next }));
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const vendorPlaceholder = useCopy("inventory-bulk-edit.vendor-by-name.placeholder", "Vendor name");

  const kinds = new Set(items.map(classificationKind));
  const categories = (catalog.data?.categories ?? []).filter((row) => kinds.has(row.kind));
  const types = (catalog.data?.types ?? []).filter((row) => categories.some((category) => category.id === row.categoryId));
  const category = categories.find((row) => row.id === draft.category);
  const type = types.find((row) => row.id === draft.type);
  const typeCategory = type && categories.find((row) => row.id === type.categoryId);
  const target: BulkTarget = {
    category: category ?? (draft.category === CLEAR ? null : undefined),
    type: type && typeCategory ? { ...type, kind: typeCategory.kind } : draft.type === CLEAR ? null : undefined,
  };
  const parLevel = draft.par === CLEAR ? null : parOf(draft.parLevel);
  const vendorLabel = draft.vendor.startsWith(NAMED) ? draft.vendor.slice(NAMED.length) : vendors.data?.find((row) => row.id === draft.vendor)?.name;

  const consumables = items.filter((item) => item.consumable).length;
  const counts = {
    category: items.filter((item) => categoryApplies(item, target)).length,
    type: items.filter((item) => typeApplies(item, target)).length,
    vendor: draft.vendor === KEEP ? 0 : consumables,
    par: draft.par === KEEP ? 0 : consumables,
  };
  const results = items.map((item) => ({ item, ...classified(item, target) }));
  const misfits = results.filter((result) => !result.fits).length;
  const losesType = draft.type === KEEP ? results.filter(({ item, typeId }) => item.typeId && !typeId).length : 0;
  const parMissing = draft.par === SET && parLevel === null;
  const blocked = items.filter((item) => !bulkAccess(item, can));
  const asked = items.filter((item) => bulkAccess(item, can) === "request" && (categoryApplies(item, target) || typeApplies(item, target))).length;
  const reached = Math.max(...Object.values(counts));

  const set: BulkSet = {
    ...(target.category !== undefined && { categoryId: target.category?.id ?? null }),
    ...(target.type !== undefined && { typeId: target.type?.id ?? null }),
    ...(draft.vendor !== KEEP && { vendor: draft.vendor === CLEAR ? null
      : draft.vendor.startsWith(NAMED) ? { name: draft.vendor.slice(NAMED.length) } : { id: draft.vendor } }),
    ...(draft.par !== KEEP && { parLevel }),
  };
  const save = async () => {
    setTried(true);
    if (misfits || parMissing) return;
    setError("");
    try {
      await saveBulkEdit(items, set, reload);
      onSaved();
    } catch (cause) {
      setError((cause as Error).message);
      // The table then shows what changed, and the next save starts from it.
      if (isStale(cause)) reload();
    }
  };

  const names = {
    category: <T id="inventory-bulk-edit.category">Category</T>,
    type: <T id="inventory-bulk-edit.type">Type</T>,
    vendor: vendorName,
    par: <T id="inventory-bulk-edit.par">Par</T>,
  };
  const unchanged: DropdownOption = { value: KEEP, label: <T id="inventory-bulk-edit.no-change">No Change</T> };
  const none: DropdownOption = { value: CLEAR, label: <T id="inventory-bulk-edit.none">None</T> };
  // Said under a field that leaves some of the items as they are.
  const applies = (field: keyof typeof names, isSet: boolean) => isSet && counts[field] < items.length && (
    <small className="bulk-edit-applies"><T id="inventory-bulk-edit.applies-to" values={{ field: names[field], count: counts[field], all: items.length }}>{"{field} applies to {count} of {all}"}</T></small>
  );
  const outcome = (field: keyof typeof names, value: ReactNode) => counts[field] > 0 && <li>{value !== undefined
    ? <Plural id="inventory-bulk-edit.will-change" count={counts[field]} values={{ field: names[field], value }}
      one="Change {field} on {count} item to {value}." other="Change {field} on {count} items to {value}." />
    : <Plural id="inventory-bulk-edit.will-clear" count={counts[field]} values={{ field: names[field] }}
      one="Clear {field} on {count} item." other="Clear {field} on {count} items." />}</li>;

  return (
    <FormDrawer
      onClose={onClose}
      title={<Plural id="inventory-bulk-edit.title" count={items.length} one="Edit {count} Item" other="Edit {count} Items" />}
      onSubmit={save}
      error={error}
      before={blocked.length > 0 && <ErrorText message={<T id="inventory-bulk-edit.blocked" values={{ names: blocked.map((item) => item.name).join(", ") }}>{"You can't edit {names}. Take them out of the selection first."}</T>} />}
      saveDisabled={!reached || blocked.length > 0}
      saveLabel={asked > 0 && asked === reached ? <T id="inventory-bulk-edit.submit">Submit for Approval</T> : <T id="inventory-bulk-edit.save">Save Changes</T>}
      cancelLabel={<T id="inventory-bulk-edit.cancel">Cancel</T>}
    >
      <div className="form-grid">
        <AddField label={names.category} htmlFor="bulk-edit-category" errorId="bulk-edit-category-error"
          error={misfits > 0 && <Plural id="inventory-bulk-edit.category-needed" count={misfits} values={{ category: typeCategory?.name }}
            one="{count} item is in another category. Pick {category} too." other="{count} items are in another category. Pick {category} too." />}>
          {/* A chosen type leaves only the category it belongs to. */}
          <Dropdown id="bulk-edit-category" searchable value={draft.category} aria-invalid={misfits > 0} aria-describedby={misfits ? "bulk-edit-category-error" : undefined}
            options={[unchanged, ...(type ? [] : [none]), ...categories.filter((row) => !type || row.id === type.categoryId)
              .map((row) => ({ value: row.id, label: row.name, group: kinds.size > 1 ? kindGroups[row.kind] : undefined }))]}
            onValueChange={(next) => change({ category: next })} />
          {applies("category", target.category !== undefined)}
        </AddField>
        <AddField label={names.type} htmlFor="bulk-edit-type">
          <Dropdown id="bulk-edit-type" searchable value={draft.type} disabled={draft.category === CLEAR}
            options={[unchanged, none, ...types.filter((row) => !category || row.categoryId === category.id)
              .map((row) => ({ value: row.id, label: row.name, group: categories.find((entry) => entry.id === row.categoryId)?.name }))]}
            onValueChange={(next) => change({ type: next })} />
          {applies("type", target.type !== undefined)}
        </AddField>
        <AddField label={names.vendor} htmlFor="bulk-edit-vendor">
          <Dropdown id="bulk-edit-vendor" searchable value={draft.vendor}
            options={[unchanged, none, ...(draft.vendor.startsWith(NAMED) ? [{ value: draft.vendor, label: vendorLabel }] : []),
              ...(vendors.data ?? []).filter((row) => !row.archivedAt).map((row) => ({ value: row.id, label: row.name }))]}
            creatable={{
              heading: <T id="inventory-bulk-edit.vendor-by-name">Not in the Directory</T>,
              placeholder: vendorPlaceholder,
              label: <T id="inventory-bulk-edit.vendor-use">Use</T>,
              onCreate: (name) => { change({ vendor: `${NAMED}${name}` }); return `${NAMED}${name}`; },
            }}
            onValueChange={(next) => change({ vendor: next })} />
          {applies("vendor", draft.vendor !== KEEP)}
        </AddField>
        <AddField label={names.par} htmlFor="bulk-edit-par" errorId="bulk-edit-par-error"
          error={tried && parMissing && <T id="inventory-bulk-edit.par-missing">Enter a par of 0 or more.</T>}>
          <Dropdown id="bulk-edit-par" value={draft.par} options={[unchanged, { value: SET, label: <T id="inventory-bulk-edit.par-set">Set Par</T> }, none]}
            onValueChange={(next) => change({ par: next })} />
          {draft.par === SET && <input type="number" min={0} step="any" inputMode="decimal" autoFocus aria-label="New Par" value={draft.parLevel}
            aria-invalid={tried && parMissing || undefined} aria-describedby={tried && parMissing ? "bulk-edit-par-error" : undefined}
            onChange={(event) => change({ parLevel: event.target.value })} />}
          {applies("par", draft.par !== KEEP)}
        </AddField>
      </div>
      {reached > 0 && <ul className="bulk-edit-outcome" aria-label="What Will Change" aria-live="polite">
        {outcome("category", category?.name)}
        {outcome("type", type?.name)}
        {losesType > 0 && <li><Plural id="inventory-bulk-edit.loses-type" count={losesType}
          one="Clear Type on {count} item, because a type goes with its category." other="Clear Type on {count} items, because a type goes with its category." /></li>}
        {outcome("vendor", vendorLabel)}
        {!parMissing && outcome("par", parLevel ?? undefined)}
        {asked > 0 && <li><Plural id="inventory-bulk-edit.needs-approval" count={asked}
          one="{count} item needs approval and changes once an Admin approves it." other="{count} items need approval, as one request, and change once an Admin approves it." /></li>}
      </ul>}
    </FormDrawer>
  );
}
