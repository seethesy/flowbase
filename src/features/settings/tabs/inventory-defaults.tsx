import { Plus, Trash2 } from "lucide-react";
import { Dropdown } from "../../../components/ui/Dropdown";
import { Button, Section } from "../../../components/shared";
import { T, useCopy } from "../../../app/copy";
import { ratioBasisLabels, ratioBasisSchema } from "../../../../shared/inventory";
import { SettingsForm, UnitField } from "../settings-form";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { useDefaultsCard } from "../use-defaults-card";

// Company settings › Setup › Inventory's defaults: the quantity a new item in a
// category starts with, and the extra a pull list adds.

const categoryLists = ["rental_category", "decor_category", "kitchen_equipment_category", "ingredient_category", "supply_category"] as const;

export function RatioDefaultsCard() {
  const categoryPlaceholder = useCopy("settings.default-settings.category.placeholder", "Category");
  const quantityPlaceholder = useCopy("settings.default-settings.quantity.placeholder", "Quantity");
  const { settings, draft, set, save, submit, dirty } = useDefaultsCard("ratios");
  const rows = draft.ratioDefaults;
  const setRatio = (index: number, field: "category" | "quantity" | "basis", value: string) =>
    set("ratioDefaults", rows.map((row, each) => (each === index ? { ...row, [field]: value } : row)));
  const categories = [...new Set(categoryLists.flatMap((key) =>
    (settings.lists[key] ?? []).filter((value) => !value.archived).map((value) => value.label)))];
  return <Section title={<T id="settings.ratio-defaults.per-guest-ratio-defaults">Per-Guest Ratio Defaults</T>} collapsible
    hint={<T id="settings.default-settings.a-new-inventory-item-in">A new inventory item in the category starts with this ratio.</T>}>
    <SettingsForm name="Ratio Defaults" rowKey="ratio-defaults" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Ratio defaults saved.")}
      saveLabel={<T id="settings.ratio-defaults.save">Save</T>}
      actions={<Button type="button" variant="outline" onClick={() => set("ratioDefaults", [...rows, { category: "", quantity: "", basis: "per_guest" }])}>
        <Plus size={16} aria-hidden="true" /><T id="settings.default-settings.add-ratio-default">Add Ratio Default</T>
      </Button>}>
      <datalist id="ratio-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist>
      <SettingsFields cardKey="ratio-defaults"><SettingsFieldBox id="ratio-rows"><div className="settings-rows">{rows.map((row, index) =>
        <div className="settings-inline" key={index}>
          <input aria-label={`Ratio ${index + 1} Category`} list="ratio-categories"
            placeholder={categoryPlaceholder} data-copy-id="settings.default-settings.category.placeholder"
            value={row.category} onChange={(event) => setRatio(index, "category", event.target.value)} />
          <input aria-label={`Ratio ${index + 1} Quantity`} type="number" min={0} step="any"
            placeholder={quantityPlaceholder} data-copy-id="settings.default-settings.quantity.placeholder"
            value={row.quantity} onChange={(event) => setRatio(index, "quantity", event.target.value)} />
          <Dropdown aria-label={`Ratio ${index + 1} Basis`} value={row.basis} onChange={(event) => setRatio(index, "basis", event.target.value)}>
            {ratioBasisSchema.options.map((basis) => <option key={basis} value={basis}>{ratioBasisLabels[basis]}</option>)}
          </Dropdown>
          <RemoveRatio index={index} onClick={() => set("ratioDefaults", rows.filter((_, each) => each !== index))} />
        </div>)}</div></SettingsFieldBox></SettingsFields>
    </SettingsForm>
  </Section>;
}

function RemoveRatio({ index, onClick }: { index: number; onClick: () => void }) {
  const label = useCopy("settings.default-settings.remove-ratio", "Remove Ratio {number}", { number: index + 1 });
  return <Button type="button" variant="destructive-ghost" size="icon" aria-label={label} title={label} onClick={onClick}>
    <Trash2 size={16} aria-hidden="true" />
  </Button>;
}

export function PullListBufferCard() {
  const { draft, set, save, submit, dirty } = useDefaultsCard("pull-list-buffer");
  return <Section title={<T id="settings.records.pull-list-buffer">Pull List Buffer</T>} collapsible>
    <SettingsForm name="Pull List Buffer" rowKey="pull-list-buffer" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Pull list buffer saved.")}
      saveLabel={<T id="settings.records.save-pull-list-buffer">Save</T>}>
      <SettingsFields cardKey="pull-list-buffer"><SettingsFieldBox id="pull-list-buffer-percent">
        <UnitField value={draft.pullListBufferPercent} onChange={(value) => set("pullListBufferPercent", value)} max={1000} step="any"
          label={<T id="settings.records.pull-list-buffer-percent">Default Buffer</T>}
          unit={<T id="settings.records.pull-list-buffer-unit">% extra</T>} />
      </SettingsFieldBox></SettingsFields>
    </SettingsForm>
  </Section>;
}
