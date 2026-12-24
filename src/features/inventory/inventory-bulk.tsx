import { useState } from "react";
import { MapPin, Truck } from "lucide-react";
import type { InventoryItem, SectionKind } from "../../../shared/inventory";
import { Plural, T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { Button, SelectionDropdown, SelectionMenu, confirmDialog } from "../../components/shared";
import { showToast } from "../../components/shared/toast";
import { inventoryApi, sectionsApi } from "../../services/core";

// The inventory tables' actions in the selection bar.

const placesOf = (item: InventoryItem) => new Set(item.stock.map((level) => level.sectionId)).size;

// Change Location: everything the selected items hold goes to one location,
// after a question that says how many items it moves and how many of them are
// in more than one place. Items already there stay as they are; onMoved gets
// the names of the ones that can't be moved.
export function ChangeLocation({ kind, items, ids, fail, onMoved }: {
  // The places this table's items are kept in.
  kind: SectionKind;
  items: InventoryItem[];
  ids: string[];
  fail: (reason: string) => void;
  onMoved: (skipped: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const places = useResource(["sections", { kind }], () => sectionsApi.list({ kind }), { reference: true });
  const choose = async (sectionId: string) => {
    fail("");
    const location = places.data!.find((section) => section.id === sectionId)!.name;
    const scattered = items.filter((item) => ids.includes(item.id) && placesOf(item) > 1).length;
    const confirmed = await confirmDialog({
      title: <Plural id="inventory-lists.change-location.question" count={ids.length} values={{ location }}
        one="Move {count} item to {location}?" other="Move {count} items to {location}?" />,
      body: scattered > 0 && <p>{ids.length === 1
        ? <T id="inventory-lists.change-location.scattered-item">This item has stock in more than one place. All of it will move.</T>
        : <Plural id="inventory-lists.change-location.scattered" count={scattered}
          one="{count} of these items has stock in more than one place. All of it will move."
          other="{count} of these items have stock in more than one place. All of it will move." />}</p>,
      confirmLabel: <T id="inventory-lists.change-location.move">Move</T>,
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const { changed, skipped } = await inventoryApi.changeLocation(ids, sectionId);
      if (changed.length) showToast({
        check: true,
        lead: <T id="inventory-lists.change-location.moved" values={{ location }}>{"Moved to {location}"}</T>,
        text: <Plural id="inventory-lists.change-location.items" count={changed.length} one="{count} item" other="{count} items" />,
      });
      else if (!skipped.length) showToast({ text: <T id="inventory-lists.change-location.already" values={{ location }}>{"Already at {location}"}</T> });
      onMoved(skipped.map((item) => `${item.name} (${item.reason})`).join(", "));
    } catch (cause) {
      fail((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SelectionDropdown icon={MapPin} label={<T id="inventory-lists.change-location.change-location">Change Location</T>} searchable disabled={busy || !places.data}
      options={(places.data ?? []).map((section) => ({ value: section.id, label: section.name }))}
      onChoose={(sectionId) => void choose(sectionId)} />
  );
}

// Set Vendor: a name typed once for every selected item.
export function SetVendor({ onSet }: { onSet: (name: string) => Promise<void> }) {
  const placeholder = useCopy("inventory-lists.bulk-vendor.vendor-name.placeholder", "Vendor name");
  const [name, setName] = useState("");
  return (
    <SelectionMenu icon={Truck} label={<T id="inventory-lists.bulk-vendor.set-vendor">Set Vendor</T>} name="Set vendor">
      {(close) => (
        <form className="selection-panel__form" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void onSet(name.trim()).then(() => { setName(""); close(); });
        }}>
          <input aria-label="Vendor for selected items" placeholder={placeholder} data-copy-id="inventory-lists.bulk-vendor.vendor-name.placeholder" data-autofocus=""
            value={name} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" disabled={!name.trim()}><T id="inventory-lists.bulk-vendor.set">Set</T></Button>
        </form>
      )}
    </SelectionMenu>
  );
}
