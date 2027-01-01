import { useState } from "react";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, FormField, Section } from "../../../components/shared";
import { usePermissions } from "../../../app/permissions";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { T, useCopy } from "../../../app/copy";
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
import { SuggestedTasksCard } from "../automatic-tasks";
import { PageSections } from "./sub-tabs";
import "../event-records-settings.css";

// Company settings › Setup's Lists, Events and Inventory, and Developer ›
// Imports, each its own page layout. shared/settings-tabs.ts lists which card
// each holds.
const inventoryColumns: CodeColumns = {
  columns: [["categories", "locations"], ["ratio-defaults", "pull-list-buffer"]],
};
const eventsColumns: CodeColumns = { columns: [["fields"], ["event-cards"]] };

export function ListsTab() {
  return <PageGrid pageKey="settings.lists">
    <Block id="lists" name="Lists" h={20}><ListSettings /></Block>
  </PageGrid>;
}

// Setup › Events: two sections, each its own page layout. Fields and Cards (the
// event fields and which cards the event page shows) and Suggested Tasks (which
// events each task template is suggested for).
export function EventsSettingsTab() {
  const manage = usePermissions().can("settings.manage");
  const label = useCopy("settings.events.sections", "Event Settings");
  const fields = useCopy("settings.events.tab.fields-and-cards", "Fields and Cards");
  const suggested = useCopy("settings.events.tab.suggested-tasks", "Suggested Tasks");
  return <PageSections label={label} sections={[
    { tab: "fields", name: fields, page: <PageGrid pageKey="settings.events" columns={eventsColumns}>
      <Block id="fields" name="Fields" h={14}><FieldsCard /></Block>
      {manage && <Block id="event-cards" name="Event Cards" h={14}><EventCardsSettingsCard /></Block>}
    </PageGrid> },
    { tab: "automatic-tasks", name: suggested, page: <PageGrid pageKey="settings.automatic-tasks">
      <Block id="automatic-tasks" name="Suggested Tasks" h={20}><SuggestedTasksCard /></Block>
    </PageGrid> },
  ]} />;
}

export function InventorySettingsTab() {
  const manage = usePermissions().can("settings.manage");
  return <PageGrid pageKey="settings.inventory" columns={inventoryColumns}>
    <Block id="categories" name="Categories and Types" h={12}><CategoriesCard /></Block>
    <Block id="locations" name="Locations" h={12}><LocationsCard /></Block>
    {manage && <Block id="ratio-defaults" name="Per-Guest Ratio Defaults" h={10}><RatioDefaultsCard /></Block>}
    {manage && <Block id="pull-list-buffer" name="Pull List Buffer" h={5}><PullListBufferCard /></Block>}
  </PageGrid>;
}

export function ImportsTab() {
  return <PageGrid pageKey="settings.imports">
    <Block id="imports" name="Imports" h={14}><ImportsCard /></Block>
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
