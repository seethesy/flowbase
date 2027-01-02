import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { useCopy } from "../../../app/copy";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { PullListBufferCard, RatioDefaultsCard } from "./inventory-defaults";
import { FieldsCard } from "../fields";
import { CategoriesCard } from "../../inventory/inventory-categories";
import { LocationsCard } from "../../inventory/inventory-sections";
import { ImportsCard } from "../imports";
import { EventCardsSettingsCard } from "../event-cards-settings";
import { ListSettings } from "../lists/list-settings";
import { SuggestedTasksCard } from "../automatic-tasks";
import { PageSections } from "./sub-tabs";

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
