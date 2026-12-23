import { useState } from "react";
import { Truck } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { Button, SelectionMenu } from "../../components/shared";

// The inventory tables' actions in the selection bar.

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
