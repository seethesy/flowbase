import { ArrowDown, ArrowUp, Eye, EyeOff, Trash2 } from "lucide-react";
import { fieldDef, readableFields, type SourceKey } from "../../../shared/fields";
import { MAX_TABLE_FILTERS, type TableFilterItem } from "../../../shared/table-filters";
import { layoutTables } from "../../../shared/layout";
import { moved, navSlug } from "../../../shared/navigation-layout";
import { Dropdown } from "../../components/ui/Dropdown";
import { arrangedFilters } from "../../components/table-filters";
import { usePageLayoutContext } from "./layout-context";
import { usePermissions } from "../permissions";
import { DeleteLayoutButton, useDeletion } from "./layout-deletion";

// A built-in filter's value in "Add filter…", apart from the field keys.
const BUILTIN = "builtin:";

// A table's filters in live edit: add a filter on any filterable
// field of the table's source (none on a table without one), rename an added
// one, hide, show or delete a built-in and add it back, delete an added one,
// and reorder them. Shown in the inspector of the table
// and of its filter bar (the Filters popover is gone). Saved in the
// page layout with the live-edit Save; Reset page layout brings the code's
// filters back. Edit chrome: its wording isn't wrapped in <T>.
export function FiltersList({
  table,
  source,
  builtins,
}: {
  table: string;
  source: SourceKey | null;
  builtins: { id: string; name: string }[];
}) {
  const layout = usePageLayoutContext()!;
  const { actor } = usePermissions();
  const deleted = useDeletion();
  const items = arrangedFilters(layout.doc?.tableFilters?.[table], builtins);
  const set = (next: TableFilterItem[]) =>
    layout.update((doc) => ({ ...doc, tableFilters: { ...doc.tableFilters, [table]: next } }));
  const patch = (index: number, values: Partial<TableFilterItem>) =>
    set(items.map((item, k) => (k === index ? { ...item, ...values } : item)));
  const nameOf = (item: TableFilterItem) =>
    item.field ? (item.label ?? (source && fieldDef(source, item.field)?.label) ?? item.field) : (builtins.find((each) => each.id === item.id)?.name ?? item.id);
  const live = items.filter((item) => !item.deleted && !item.removed);
  const used = new Set(live.flatMap((item) => (item.field ? [item.field] : [])));
  // Not a field the table hides.
  const hidden = layoutTables[table]?.hiddenFields ?? [];
  // Deleted built-ins, to put back where they were (not one deleted forever).
  const gone = items.filter((item) => !item.field && item.deleted && !item.removed);
  // A field named as a deleted built-in is left out, so a name is listed once.
  const goneNames = new Set(gone.map(nameOf));
  const addable = actor && source && live.length < MAX_TABLE_FILTERS
    ? readableFields(actor, source).filter((field) => field.filterable && !used.has(field.key) && !hidden.includes(field.key) && !goneNames.has(field.label))
    : [];
  return (
    <div className="table-filters-editor" role="group" aria-label="Filters">
          <ul>
            {items.map((item, index) => {
              if (item.deleted || item.removed) return null;
              const name = nameOf(item);
              const position = live.indexOf(item);
              return (
                <li key={item.id} className={item.hidden ? "is-hidden" : undefined}>
                  {item.field ? (
                    <input
                      aria-label={`Label of ${name} filter`}
                      defaultValue={name}
                      maxLength={60}
                      onBlur={(event) => {
                        const label = event.target.value.trim();
                        const field = source && fieldDef(source, item.field!)?.label;
                        if (label && label !== name) patch(index, { label: label === field ? undefined : label });
                      }}
                    />
                  ) : (
                    <span>{name}</span>
                  )}
                  <span className="table-filters-actions">
                    <button type="button" aria-label={`Move ${name} filter up`} disabled={position <= 0}
                      onClick={() => set(moved(items, index, items.indexOf(live[position - 1]) - index))}>
                      <ArrowUp size={13} />
                    </button>
                    <button type="button" aria-label={`Move ${name} filter down`} disabled={position >= live.length - 1}
                      onClick={() => set(moved(items, index, items.indexOf(live[position + 1]) - index))}>
                      <ArrowDown size={13} />
                    </button>
                    {item.field ? (
                      <button type="button" className="layout-delete layout-delete--neutral" aria-label={`Remove ${name} filter`} onClick={() => patch(index, { removed: true })}>
                        <Trash2 size={13} />
                      </button>
                    ) : <>
                      {item.hidden ? <button type="button" aria-label={`Show ${name} filter`} onClick={() => patch(index, { hidden: undefined })}><Eye size={13} /></button>
                        : <button type="button" className="layout-action-hide" aria-label={`Hide ${name} filter`} onClick={() => patch(index, { hidden: true })}><EyeOff size={13} /></button>}
                      <DeleteLayoutButton name={`${name} filter`} onDelete={() => patch(index, { deleted: deleted(`${name} filter`) })} />
                    </>}
                  </span>
                </li>
              );
            })}
          </ul>
          {addable.length + gone.length > 0 && (
            <Dropdown
              aria-label="Add filter"
              value=""
              onChange={(event) => {
                const field = event.target.value;
                if (!field) return;
                const back = gone.find((item) => `${BUILTIN}${item.id}` === field);
                if (back) {
                  patch(items.indexOf(back), { hidden: undefined, deleted: undefined });
                  return;
                }
                const id = navSlug(`f-${field}`, items.map((item) => item.id));
                set([...items, { id, field }]);
              }}
            >
              <option value="">Add filter…</option>
              {gone.map((item) => (
                <option key={item.id} value={`${BUILTIN}${item.id}`}>
                  {nameOf(item)}
                </option>
              ))}
              {addable.map((field) => (
                <option key={field.key} value={field.key}>
                  {field.label}
                </option>
              ))}
            </Dropdown>
          )}
    </div>
  );
}
