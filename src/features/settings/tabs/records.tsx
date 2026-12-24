import { useState } from "react";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, FormField, Section } from "../../../components/shared";
import { usePermissions } from "../../../app/permissions";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { T } from "../../../app/copy";
import { SaveMessages, useSaveState } from "./common";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { RatioDefaultsCard } from "./defaults";
import { FieldsCard } from "../fields";
import { CategoriesCard } from "../../inventory/inventory-categories";
import { LocationsCard } from "../../inventory/inventory-sections";
import { ImportsCard } from "../imports";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { EventCardsSettingsCard } from "../event-cards-settings";
import { ListSettings } from "../lists/list-settings";
import { ListValues } from "../lists/list-values";
import { SuggestedTasksCard } from "../automatic-tasks";
import { SubTabs } from "./sub-tabs";
import "../event-records-settings.css";

// Company settings › Records split into four tabs: Lists, Events,
// Inventory and Imports, each its own page layout. The cards are those of the
// Records tab with the same permissions;
// shared/settings-tabs.ts lists which card each tab holds.
const inventoryColumns: CodeColumns = {
  columns: [["categories", "locations"], ["ratio-defaults", "pull-list-buffer"]],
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
    { tab: "fields", name: "Fields and Cards", page: <PageGrid pageKey="settings.events" columns={eventsColumns}>
      <Block id="fields" name="Fields" h={14}><FieldsCard /></Block>
      {manage && <Block id="event-cards" name="Event cards" h={14}><EventCardsSettingsCard /></Block>}
      {manage && <Block id="cost-categories" name="Cost categories" h={12}><CostCategoriesCard /></Block>}
    </PageGrid> },
    { tab: "automatic-tasks", name: "Suggested Tasks", page: <PageGrid pageKey="settings.automatic-tasks">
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
  return <Section title={<T id="settings.records.pull-list-buffer">Pull List Buffer</T>} collapsible>
    <form onSubmit={(event) => {
      event.preventDefault();
      void save.run(async () => {
        const latest = (await settingsApi.load()).defaults;
        await settingsApi.saveDefaults({ ...latest, pullListBufferPercent: Number(value) });
      }, "Pull list buffer saved.");
    }}>
      <SettingsFields cardKey="pull-list-buffer"><SettingsFieldBox id="pull-list-buffer-percent"><FormField label={<T id="settings.records.pull-list-buffer-percent">Default Buffer (%)</T>}>
        <input type="number" min="0" max="1000" step="any" value={value} onChange={(event) => setValue(event.target.value)} />
      </FormField></SettingsFieldBox></SettingsFields>
      <SaveMessages error={save.error} notice={save.notice} />
      <Button shortcut="save" type="submit" disabled={save.busy}><T id="settings.records.save-pull-list-buffer">Save Buffer</T></Button>
    </form>
  </Section>;
}

// What an event's costs are filed under, on its Financials card. The same list
// is on Lists, with every other one.
function CostCategoriesCard() {
  return <Section title={<T id="settings.cost-categories.title">Cost Categories</T>} collapsible>
    <ListValues listKey="cost_category" />
  </Section>;
}
