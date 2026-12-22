import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, List, Lock } from "lucide-react";
import { Dropdown } from "../../../components/ui/Dropdown";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, FormField, Section, EmptyState, HintTip } from "../../../components/shared";
import { usePermissions } from "../../../app/permissions";
import { listKeys, listLabels, type ListKey, type ListValue } from "../../../../shared/settings";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { T, useCopy } from "../../../app/copy";
import { SaveMessages, useSaveState } from "./common";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { RatioDefaultsCard } from "./defaults";
import { FieldsCard } from "../fields";
import { CategoriesCard } from "../../inventory/inventory-categories";
import { LocationsCard } from "../../inventory/inventory-sections";
import { ImportsCard } from "../imports";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { EventCardsSettingsCard } from "../event-cards-settings";
import { DrinkPackagesCard } from "../drink-packages";
import { settingsCardLink } from "../../../../shared/settings-tabs";
import { PositionSkillsPicker, SkillsSettings } from "../skills-settings";
import { SuggestedTasksCard } from "../automatic-tasks";
import { SubTabs } from "./sub-tabs";
import "../event-records-settings.css";

// Company settings › Records split into four tabs: Lists, Events,
// Inventory and Imports, each its own page layout. The cards are those of the
// Records tab with the same permissions;
// shared/settings-tabs.ts lists which card each tab holds.
const inventoryColumns: CodeColumns = {
  columns: [["categories", "locations"], ["ratio-defaults", "pull-list-buffer"]],
  below: ["drink-packages"],
};
const eventsColumns: CodeColumns = { columns: [["fields"], ["event-cards", "cost-categories"]] };

export function ListsTab() {
  return <PageGrid pageKey="settings.lists">
    <Block id="lists" name="Lists" h={20}><ListSettings /></Block>
  </PageGrid>;
}

// Company settings › Events: two sub-tabs, each its own page layout. Fields and cards
// (the event fields, which cards the event page shows and the Cost categories
// its Financials card offers) and Suggested tasks
// (which events each task template is suggested for).
export function EventsSettingsTab() {
  const manage = usePermissions().can("settings.manage");
  return <SubTabs copyKey="settings.events" tabs={[
    { tab: "fields", name: "Fields and cards", page: <PageGrid pageKey="settings.events" columns={eventsColumns}>
      <Block id="fields" name="Fields" h={14}><FieldsCard /></Block>
      {manage && <Block id="event-cards" name="Event cards" h={14}><EventCardsSettingsCard /></Block>}
      {manage && <Block id="cost-categories" name="Cost categories" h={12}><CostCategoriesCard /></Block>}
    </PageGrid> },
    { tab: "automatic-tasks", name: "Suggested tasks", page: <PageGrid pageKey="settings.automatic-tasks">
      <Block id="automatic-tasks" name="Suggested tasks" h={20}><SuggestedTasksCard /></Block>
    </PageGrid> },
  ]} />;
}

export function InventorySettingsTab() {
  const manage = usePermissions().can("settings.manage");
  return <PageGrid pageKey="settings.inventory" columns={inventoryColumns}>
    <Block id="categories" name="Categories and types" h={12}><CategoriesCard /></Block>
    <Block id="locations" name="Locations" h={12}><LocationsCard /></Block>
    {manage && <Block id="ratio-defaults" name="Per-guest ratio defaults" h={10}><RatioDefaultsCard /></Block>}
    {manage && <Block id="pull-list-buffer" name="Pull list buffer" h={5}><PullListBufferCard /></Block>}
    {manage && <Block id="drink-packages" name="Drink packages" h={16}><DrinkPackagesCard /></Block>}
  </PageGrid>;
}

export function ImportsTab() {
  const permissions = usePermissions();
  return <PageGrid pageKey="settings.imports">
    {permissions.can("imports.run") && <Block id="imports" name="Imports" h={14}><ImportsCard /></Block>}
  </PageGrid>;
}

function PullListBufferCard() {
  const settings = useBusinessSettings();
  const [value, setValue] = useState(String(settings.defaults.pullListBufferPercent));
  const save = useSaveState();
  return <Section title={<T id="settings.records.pull-list-buffer">Pull list buffer</T>} collapsible>
    <form onSubmit={(event) => {
      event.preventDefault();
      void save.run(async () => {
        const latest = (await settingsApi.load()).defaults;
        await settingsApi.saveDefaults({ ...latest, pullListBufferPercent: Number(value) });
      }, "Pull list buffer saved.");
    }}>
      <SettingsFields cardKey="pull-list-buffer"><SettingsFieldBox id="pull-list-buffer-percent"><FormField label={<T id="settings.records.pull-list-buffer-percent">Default buffer (%)</T>}>
        <input type="number" min="0" max="1000" step="any" value={value} onChange={(event) => setValue(event.target.value)} />
      </FormField></SettingsFieldBox></SettingsFields>
      <SaveMessages error={save.error} notice={save.notice} />
      <Button type="submit" disabled={save.busy}><T id="settings.records.save-pull-list-buffer">Save buffer</T></Button>
    </form>
  </Section>;
}

function ListSettings() {
  // Skills is a choice of its own, with categories.
  const [key, setKey] = useState<ListKey | "skills">("staff_position");
  return (
    <Section title={<T id="settings.list-settings.lists">Lists</T>} collapsible>
      <LayoutRow rowKey="lists.hint"><p className="settings-hint">
        <T id="settings.list-settings.the-choices-offered-in-forms">{"The choices offered in forms. Archived values stay on records that already use them but can't be picked for new ones. Inventory locations are managed on "}</T><Link to={settingsCardLink("locations")}><T id="settings.list-settings.inventory-locations">Locations</T></Link><T id="settings.list-settings.bar-categories-are-built-in">; bar categories are built in.</T>
      </p></LayoutRow>
      <LayoutRow rowKey="lists.picker"><FormField label={<T id="settings.list-settings.list">List</T>}>
        <Dropdown value={key} onChange={(e) => setKey(e.target.value as ListKey | "skills")}>
          {listKeys.map((option) => (
            <option key={option} value={option}>
              {listLabels[option]}
            </option>
          ))}
          <option value="skills"><T id="settings.list-settings.skills">Skills</T></option>
        </Dropdown>
      </FormField></LayoutRow>
      {key === "skills" ? <SkillsSettings /> : <ListValuesEditor key={key} listKey={key} />}
    </Section>
  );
}

// What an event's costs are filed under, on its Financials card. The same list
// is on Lists, with every other one.
function CostCategoriesCard() {
  return <Section title={<T id="settings.cost-categories.title">Cost categories</T>} collapsible>
    <ListValuesEditor listKey="cost_category" />
  </Section>;
}

// One list's values: rename, reorder, archive, restore and add.
function ListValuesEditor({ listKey: key }: { listKey: ListKey }) {
  const newValuePlaceholder = useCopy("settings.list-settings.new-value.placeholder", "New value");
  const settings = useBusinessSettings();
  const [label, setLabel] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const save = useSaveState();
  const values = settings.lists[key] ?? [];
  const active = values.filter((value) => !value.archived);
  const archived = values.filter((value) => value.archived);
  // A built-in value (Event types' Internal) stays last, with no rename,
  // archive or move.
  const movable = active.filter((value) => !value.builtIn);
  const builtIn = active.filter((value) => value.builtIn);
  const move = (value: ListValue, by: -1 | 1) => {
    const ids = movable.map((item) => item.id);
    const from = ids.indexOf(value.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void save.run(
      () => settingsApi.order(key, [...ids, ...builtIn.map((item) => item.id), ...archived.map((item) => item.id)]),
      "Order saved.",
    );
  };
  return (
    <>
      <SaveMessages error={save.error} notice={save.notice} />
      <ul className="settings-list" aria-label={listLabels[key]}>
        {movable.map((value, index) => (
          <li key={value.id}>
            {renaming?.id === value.id ? (
              <form
                className="settings-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save
                    .run(() => settingsApi.renameValue(value.id, renaming.label), "Renamed.")
                    .then((ok) => ok && setRenaming(null));
                }}
              >
                <input
                  aria-label={`New name for ${value.label}`}
                  value={renaming.label}
                  maxLength={100}
                  autoFocus
                  onChange={(e) => setRenaming({ id: value.id, label: e.target.value })}
                />
                <Button type="submit" disabled={save.busy}>
                  <T id="settings.list-settings.save">Save</T>
                </Button>
                <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                  <T id="settings.list-settings.cancel">Cancel</T>
                </Button>
              </form>
            ) : (
              <>
                <span>{value.label}</span>
                <span className="settings-actions"><LayoutRow rowKey="lists.value-actions">
                  {key === "staff_position" && <PositionSkillsPicker positionId={value.id} positionLabel={value.label} />}
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Move ${value.label} up`}
                    disabled={save.busy || index === 0}
                    onClick={() => move(value, -1)}
                  >
                    <ArrowUp size={14} />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Move ${value.label} down`}
                    disabled={save.busy || index === movable.length - 1}
                    onClick={() => move(value, 1)}
                  >
                    <ArrowDown size={14} />
                  </Button>
                  <Button
                    variant="outline"
                    disabled={save.busy}
                    onClick={() => setRenaming({ id: value.id, label: value.label })}
                  >
                    <T id="settings.list-settings.rename">Rename</T>
                  </Button>
                  <Button
                    variant="outline"
                    disabled={save.busy}
                    onClick={() =>
                      void save.run(
                        () => settingsApi.setArchived(value.id, true),
                        `${value.label} archived.`,
                      )
                    }
                  >
                    <T id="settings.list-settings.archive">Archive</T>
                  </Button>
                </LayoutRow></span>
              </>
            )}
          </li>
        ))}
        {builtIn.map((value) => (
          <li key={value.id} className="settings-list__built-in">
            <span className="settings-built-in">
              <Lock size={14} aria-hidden="true" />
              <span>{value.label}</span>
              <HintTip field={value.label}><T id="settings.list-settings.built-in-hint">Built in. Choosing it makes an event internal.</T></HintTip>
            </span>
          </li>
        ))}
      </ul>
      {!active.length && <EmptyState compact icon={List} title={<T id="settings.list-settings.no-values-yet">No values yet.</T>} />}
      <form
        className="settings-inline"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim()) return save.fail("Enter a value.");
          void save
            .run(() => settingsApi.addValue(key, label.trim()), `${label.trim()} added.`)
            .then((ok) => ok && setLabel(""));
        }}
      >
        <LayoutRow rowKey="lists.add"><input
          aria-label={`Add to ${listLabels[key]}`}
          placeholder={newValuePlaceholder} data-copy-id="settings.list-settings.new-value.placeholder"
          value={label}
          maxLength={100}
          onChange={(e) => setLabel(e.target.value)}
        />
        <Button type="submit" disabled={save.busy}>
          <T id="settings.list-settings.add">Add</T>
        </Button></LayoutRow>
      </form>
      {archived.length > 0 && (
        <details className="settings-archived">
          <summary><T id="settings.list-settings.archived" values={{ archivedCount: archived.length }}>{"Archived ({archivedCount})"}</T></summary>
          <ul className="settings-list">
            {archived.map((value) => (
              <li key={value.id}>
                {/* Restore is one item on every archived row. */}
                <LayoutRow rowKey="lists.archived-row">
                <span>{value.label}</span>
                <Button
                  variant="outline"
                  disabled={save.busy}
                  onClick={() =>
                    void save.run(
                      () => settingsApi.setArchived(value.id, false),
                      `${value.label} restored.`,
                    )
                  }
                >
                  <T id="settings.list-settings.restore">Restore</T>
                </Button>
                </LayoutRow>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
