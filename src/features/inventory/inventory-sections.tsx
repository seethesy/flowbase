import { Dropdown } from "../../components/ui/Dropdown";
import { Allowed } from "../../app/permissions";
import { useState } from "react";
import type { ColumnDef } from "../../components/shared/table-features";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import {
  sectionKindLabels,
  sectionKindSchema,
  type SectionKind,
} from "../../../shared/inventory";
import { sectionsApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import {
  Button,
  FilterBar,
  Section,
  FormField,
  LoadingSkeleton,
  ErrorText,
  DataTable,
} from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { FilterItem } from "../../components/table-filters";
import { usePageLayoutContext } from "../../app/live-edit/layout-state";
import { LayoutRow } from "../../app/live-edit/layout-row";
import "./inventory.css";
import { RoundCheck } from "../../components/ui/round-check";
import { T, LabelT } from "../../app/copy";

// Company settings › Setup › Inventory › Locations (a card):
// where stock lives, and the kitchen's storage areas. Admin adds,
// renames, reorders and archives them; a location that still holds stock can't
// be archived.
export function LocationsCard() {
  const layout = usePageLayoutContext();
  const tableMode = Boolean(layout?.editing || layout?.doc?.tables["settings.locations"]);
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({ archived: [archived, setArchived, false] });
  const sections = useResource(
    ["sections", { archived }],
    () => sectionsApi.list({ archived }),
  );
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SectionKind>("location");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
      sections.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  type Location = NonNullable<typeof sections.data>[number];
  const columns: ColumnDef<Location, unknown>[] = [
    { accessorKey: "name", header: "Location" },
    { accessorKey: "kind", header: "List", cell: ({ row }) => sectionKindLabels[row.original.kind] },
    { accessorKey: "totalQuantity", header: "In Stock", cell: ({ row }) => Number(row.original.totalQuantity.toFixed(4)) },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => {
      const location = row.original;
      const peers = (sections.data ?? []).filter((section) => section.kind === location.kind);
      const index = peers.findIndex((section) => section.id === location.id);
      const moveRow = (by: -1 | 1) => {
        const ids = peers.map((section) => section.id);
        [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
        void run(() => sectionsApi.reorder(location.kind, ids));
      };
      return <span className="settings-actions"><Allowed action="inventory.sections">
        {archived ? <Button variant="ghost" onClick={() => void run(() => sectionsApi.setArchived(location.id, false))}><T id="inventory-sections.locations-page.restore" values={{ name: location.name }}>{"Restore {name}"}</T></Button> : <>
          <Button variant="ghost" disabled={index === 0} aria-label={`Move ${location.name} Up`} onClick={() => moveRow(-1)}><ArrowUp size={14} /></Button>
          <Button variant="ghost" disabled={index === peers.length - 1} aria-label={`Move ${location.name} Down`} onClick={() => moveRow(1)}><ArrowDown size={14} /></Button>
          <Button variant="ghost" onClick={() => setRenaming({ id: location.id, name: location.name })}><T id="inventory-sections.locations-page.rename" values={{ name: location.name }}>{"Rename {name}"}</T></Button>
          <Button variant="ghost" onClick={() => void run(() => sectionsApi.setArchived(location.id, true))}><T id="inventory-sections.locations-page.archive" values={{ name: location.name }}>{"Archive {name}"}</T></Button>
        </>}
        {renaming?.id === location.id && <form onSubmit={(event) => { event.preventDefault(); void run(async () => { await sectionsApi.rename(location.id, renaming.name); setRenaming(null); }); }}>
          <input aria-label={`Rename ${location.name}`} value={renaming.name} onChange={(event) => setRenaming({ id: location.id, name: event.target.value })} />
          <Button shortcut="save" type="submit"><T id="inventory-sections.locations-page.save-name">Save Name</T></Button>
        </form>}
      </Allowed></span>;
    } },
  ];
  return (
    <Section title={<T id="inventory-sections.locations-page.locations">Locations</T>} collapsible>
      <LayoutRow rowKey="locations.hint"><p className="settings-hint"><T id="inventory-sections.locations-page.where-stock-lives-vendor-holds">Where stock lives. Vendor holds sub-rented items; the kitchen keeps ingredients in its own storage.</T></p></LayoutRow>
      <ErrorText message={error} />
      {!archived && (
        <Allowed action="inventory.sections">
          <form
            className="inline-row"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return setError("Name is required.");
              void run(async () => {
                await sectionsApi.create({ name, kind });
                setName("");
              });
            }}
          >
            <LayoutRow rowKey="locations.add"><FormField label={<T id="inventory-sections.locations-page.new-location-name">New Location Name</T>}>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </FormField>
            <FormField label={<T id="inventory-sections.locations-page.list">List</T>}>
              <Dropdown
                value={kind}
                onChange={(e) => setKind(e.target.value as SectionKind)}
              >
                {sectionKindSchema.options.map((option) => (
                  <option key={option} value={option}>
                    {sectionKindLabels[option]}
                  </option>
                ))}
              </Dropdown>
            </FormField>
            <Button type="submit">
              <Plus size={14} /><T id="inventory-sections.locations-page.add-location">{" Add Location"}</T>
            </Button></LayoutRow>
          </form>
        </Allowed>
      )}
      <FilterBar table="settings.locations" state={filters} clear={false}>
        <FilterItem id="locations-show-archived" name="Show Archived" keys={["archived"]}><label className="checkbox-filter">
          <RoundCheck
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          <T id="inventory-sections.locations-page.show-archived">Show Archived</T>
        </label></FilterItem>
      </FilterBar>
      {sections.data && tableMode && <DataTable copyKey="settings.locations" data={sections.data} columns={columns} label={<T id="inventory-sections.locations-page.locations">Locations</T>} labelOne={<T id="inventory-sections.locations-page.locations-one">Location</T>} />}
      {sections.error ? (
        <ErrorText message={sections.error} />
      ) : !sections.data ? (
        <LoadingSkeleton />
      ) : (
        !tableMode && sectionKindSchema.options.map((group) => {
          const rows = (sections.data ?? []).filter((section) => section.kind === group);
          // Moves one row up or down and saves the whole list's order.
          const move = (index: number, by: number) => {
            const ids = rows.map((row) => row.id);
            [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
            void run(() => sectionsApi.reorder(group, ids));
          };
          return (
          <div className="settings-category" key={group}>
            <h3><LabelT id="labels.section-kind" value={group}>{sectionKindLabels[group]}</LabelT></h3>
            {/* a long row scrolls inside the card, never past its edge. */}
            <div className="table-scroll">
            <table className="stock-table">
              <tbody>
                {rows.map((section, index) => (
                    <tr key={section.id}>
                      <td>
                        {renaming?.id === section.id ? (
                          <form
                            className="inline-row"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void run(async () => {
                                await sectionsApi.rename(
                                  section.id,
                                  renaming.name,
                                );
                                setRenaming(null);
                              });
                            }}
                          >
                            <FormField label={<T id="inventory-sections.locations-page.rename" values={{ name: section.name }}>{"Rename {name}"}</T>}>
                              <input
                                autoFocus
                                value={renaming.name}
                                onChange={(e) =>
                                  setRenaming({
                                    id: section.id,
                                    name: e.target.value,
                                  })
                                }
                              />
                            </FormField>
                            <Button shortcut="save" type="submit"><T id="inventory-sections.locations-page.save-name">Save Name</T></Button>
                          </form>
                        ) : (
                          section.name
                        )}
                      </td>
                      <td>
                        <T id="inventory-sections.locations-page.in-stock" values={{ Number: Number(section.totalQuantity.toFixed(4)) }}>{"{Number} in stock"}</T>
                      </td>
                      <td>
                        {archived ? (
                          <Allowed action="inventory.sections">
                            <Button
                              variant="ghost"
                              onClick={() =>
                                run(() =>
                                  sectionsApi.setArchived(section.id, false),
                                )
                              }
                            >
                              <T id="inventory-sections.locations-page.restore" values={{ name: section.name }}>{"Restore {name}"}</T>
                            </Button>
                          </Allowed>
                        ) : (
                          <>
                            <Allowed action="inventory.sections">
                              <Button variant="ghost" disabled={index === 0} aria-label={`Move ${section.name} Up`}
                                onClick={() => move(index, -1)}>
                                <ArrowUp size={14} />
                              </Button>
                              <Button variant="ghost" disabled={index === rows.length - 1} aria-label={`Move ${section.name} Down`}
                                onClick={() => move(index, 1)}>
                                <ArrowDown size={14} />
                              </Button>
                            </Allowed>
                            <Allowed action="inventory.sections">
                              <Button
                                variant="ghost"
                                onClick={() =>
                                  setRenaming({
                                    id: section.id,
                                    name: section.name,
                                  })
                                }
                              >
                                <T id="inventory-sections.locations-page.rename" values={{ name: section.name }}>{"Rename {name}"}</T>
                              </Button>
                            </Allowed>
                            <Allowed action="inventory.sections">
                              <Button
                                variant="ghost"
                                onClick={() =>
                                  run(() =>
                                    sectionsApi.setArchived(section.id, true),
                                  )
                                }
                              >
                                <T id="inventory-sections.locations-page.archive" values={{ name: section.name }}>{"Archive {name}"}</T>
                              </Button>
                            </Allowed>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            </div>
          </div>
          );
        })
      )}
    </Section>
  );
}
