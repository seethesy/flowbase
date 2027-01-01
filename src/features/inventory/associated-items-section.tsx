import { Plus } from "lucide-react";
import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { z } from "zod";
import { associatedItemViewSchema, type AssociatedItem } from "../../../shared/associated-items";
import { useResource } from "../../app/useResource";
import { Plural, T } from "../../app/copy";
import { Button, ErrorText, Section } from "../../components/shared";
import type { EditProblem } from "../../components/shared/page-edit";
import { associatedItemsApi } from "../../services/associated-items";
import { useBusinessSettings } from "../../services/settings";
import { Dropdown } from "../../components/ui/Dropdown";
import { ItemPicker } from "./item-picker";
import { RoundCheck } from "../../components/ui/round-check";

// A recipe's or bar item's Associated items: the Master items an
// event needs with it. The page loads the saved rows; in the page's Edit they
// are the draft's rows, with Add associated item and Remove, and the page's
// Save changes saves them with the rest of the record.
export type AssociatedItemView = z.infer<typeof associatedItemViewSchema>;
// A row of the page's draft, keyed so its inputs can be found and marked.
export type AssociatedRow = AssociatedItem & { key: string };

let nextKey = 0;
const emptyRow = (): AssociatedRow => ({
  key: `new-${nextKey++}`, item: "", subitem: null, quantity: 1, basis: "event", perGuests: null, countOnce: false, buffer: { mode: "default" },
});
const rowOf = (row: AssociatedItem): AssociatedItem => ({
  item: row.item, subitem: row.subitem, quantity: row.quantity, basis: row.basis, perGuests: row.perGuests, countOnce: row.countOnce, buffer: row.buffer,
});

// The saved rows as the draft's (keyed by position, so an untouched draft
// matches its record), or null while they aren't loaded.
export const associatedRowsOf = (rows: readonly AssociatedItemView[] | null | undefined): AssociatedRow[] | null =>
  rows ? rows.map((row, index) => ({ ...rowOf(row), key: `saved-${index}` })) : null;
// The draft's rows as the API takes them.
export const associatedInputOf = (rows: readonly AssociatedRow[]): AssociatedItem[] => rows.map(rowOf);
export const associatedChanged = (draft: readonly AssociatedRow[] | null, saved: readonly AssociatedItemView[] | null | undefined) =>
  draft !== null && JSON.stringify(associatedInputOf(draft)) !== JSON.stringify((saved ?? []).map(rowOf));

// The first row that stops Save changes, in the card's order: an Item picked,
// each Item once, a quantity above 0, and a whole number of guests for "per X
// guests". Inputs carry `associated.<row key>.<field>`.
export function associatedProblem(rows: readonly AssociatedRow[] | null): EditProblem | null {
  const seen = new Set<string>();
  for (const [index, row] of (rows ?? []).entries()) {
    const where = `Associated Items › Row ${index + 1}`;
    const field = (name: string) => `associated.${row.key}.${name}`;
    if (!row.item.trim()) return { field: field("item"), message: `${where}: pick an Item.` };
    const item = row.item.toLocaleLowerCase();
    if (seen.has(item)) return { field: field("item"), message: `${where}: ${row.item} is already listed; each Item can appear only once.` };
    seen.add(item);
    if (!(row.quantity > 0)) return { field: field("quantity"), message: `${where} quantity: enter more than 0.` };
    if (row.basis === "guests" && !(row.perGuests !== null && Number.isInteger(row.perGuests) && row.perGuests > 0))
      return { field: field("perGuests"), message: `${where} guests: enter a whole number of guests above 0.` };
    if (row.buffer.mode === "custom" && !(row.buffer.percent >= 0 && row.buffer.percent <= 1000))
      return { field: field("buffer"), message: `${where} buffer: enter a percent from 0 to 1000.` };
  }
  return null;
}

type FieldProps = (key: string) => Pick<InputHTMLAttributes<HTMLElement>, "aria-invalid" | "aria-required"> & { "data-edit-field": string };

export function AssociatedItemsSection({ source, saved, error, draft, onDraft, field, empty, onAdd }: {
  source: "recipe" | "bar";
  // The saved rows (undefined while loading).
  saved: readonly AssociatedItemView[] | undefined;
  error?: string;
  // The page's draft rows while it is in Edit, else null.
  draft: AssociatedRow[] | null;
  onDraft: (change: (rows: AssociatedRow[]) => AssociatedRow[]) => void;
  field: FieldProps;
  // With no rows outside Edit: the card's empty line, and (for those who may
  // edit) an add action that starts the page's Edit.
  empty?: ReactNode;
  onAdd?: () => void;
}) {
  const settings = useBusinessSettings();
  const ids = useId();
  const lookup = useResource(["master-item-lookup"], associatedItemsApi.lookup, { reference: true });
  const editing = draft !== null;
  const rows: readonly (AssociatedItem & { key: string })[] = draft ?? (saved ?? []).map((row, index) => ({ ...row, key: `saved-${index}` }));
  const change = (key: string, update: (row: AssociatedRow) => AssociatedRow) =>
    onDraft((current) => current.map((row) => (row.key === key ? update(row) : row)));
  if (empty && !editing && saved && !rows.length && !error)
    return <Section title={<T id="associated-items.title">Associated Items</T>}>
      <p className="muted">{empty}</p>
      {onAdd && <div className="inline-row associated-items-actions"><Button type="button" variant="outline" onClick={onAdd}><Plus size={16} aria-hidden="true" /><T id="associated-items.add">Add Associated Item</T></Button></div>}
    </Section>;
  return <Section title={<T id="associated-items.title">Associated Items</T>}>
    {error && <ErrorText message={error} />}
    <div style={{ maxHeight: 430, overflowY: "auto" }}><table className="stock-table"><thead><tr>
      <th><T id="associated-items.item">Item</T></th>
      <th><T id="associated-items.subitem">Subitem</T></th>
      <th><T id="associated-items.how-many">How Many</T></th>
      <th><T id="associated-items.buffer">Buffer</T></th>
      {editing && <th><T id="associated-items.actions">Actions</T></th>}
    </tr></thead><tbody>
      {rows.map((row, index) => {
        const choice = lookup.data?.find((entry) => entry.item === row.item);
        const archived = saved?.find((entry) => entry.item === row.item)?.archived;
        const at = (name: string) => field(`associated.${row.key}.${name}`);
        return <tr key={row.key}>
          <td>{editing ? <span data-edit-field={at("item")["data-edit-field"]}><ItemPicker list="master" label={`Item ${index + 1}`} value={row.item} invalid={at("item")["aria-invalid"] ? true : undefined}
            placeholder={<T id="associated-items.pick-item">Pick an Item</T>} options={[...(lookup.data ?? []).map((entry) => entry.item), ...(row.item && !choice ? [row.item] : [])].map((item) => ({ value: item, label: item, text: item }))}
            onPick={(item) => change(row.key, (current) => ({ ...current, item, subitem: null }))}
            onAdded={(added) => change(row.key, (current) => ({ ...current, item: added.item || added.name, subitem: null }))}
            quantity={() => document.getElementById(`${ids}-${row.key}`)} /></span> : row.item}
          {archived && <span className="badge warning" role="status"><T id="associated-items.archived-warning">Archived Master Item or Subitem</T></span>}</td>
          <td>{choice?.hasSubitems ? editing ? <Dropdown aria-label={`Subitem ${index + 1}`} value={row.subitem ?? ""} onChange={(event) => change(row.key, (current) => ({ ...current, subitem: event.target.value || null }))}>
            <option value=""><T id="associated-items.each-event-picks">Each Event Picks</T></option>
            {choice.subitems.map((subitem) => <option key={subitem} value={subitem}>{subitem}</option>)}
          </Dropdown> : row.subitem ?? <T id="associated-items.each-event-picks">Each Event Picks</T> : "—"}</td>
          <td>{editing ? <div className="inline-row">
            <input id={`${ids}-${row.key}`} aria-label={`Quantity ${index + 1}`} type="number" min="0.001" step="any" value={row.quantity} {...at("quantity")} onChange={(event) => change(row.key, (current) => ({ ...current, quantity: Number(event.target.value) }))} />
            <Dropdown aria-label={`Basis ${index + 1}`} value={row.basis} onChange={(event) => change(row.key, (current) => ({ ...current, basis: event.target.value as AssociatedItem["basis"], perGuests: event.target.value === "guests" ? 50 : null }))}>
              <option value="event">per event</option><option value="guest">per guest</option><option value="guests">per X guests</option><option value="source_unit">{source === "recipe" ? "per serving" : "per stock unit"}</option>
            </Dropdown>
            {row.basis === "guests" && <input aria-label={`Guests Per Unit ${index + 1}`} type="number" min="1" step="1" value={row.perGuests ?? 50} {...at("perGuests")} onChange={(event) => change(row.key, (current) => ({ ...current, perGuests: Number(event.target.value) }))} />}
            <label><RoundCheck checked={row.countOnce} onChange={(event) => change(row.key, (current) => ({ ...current, countOnce: event.target.checked }))} /><T id="associated-items.count-once">Count Once</T></label>
          </div> : <>{row.quantity} {row.basis === "guests" ? <Plural id="associated-items.per-guests" count={row.perGuests ?? 0} values={{ count: row.perGuests }} one="per {count} guest" other="per {count} guests" /> : row.basis === "source_unit" ? source === "recipe" ? <T id="associated-items.per-serving">per serving</T> : <T id="associated-items.per-stock-unit">per stock unit</T> : row.basis === "guest" ? <T id="associated-items.per-guest">per guest</T> : <T id="associated-items.per-event">per event</T>}{row.countOnce && <T id="associated-items.count-once"> Count Once</T>}</>}</td>
          <td>{editing ? <div className="inline-row"><Dropdown aria-label={`Buffer ${index + 1}`} value={row.buffer.mode} onChange={(event) => change(row.key, (current) => ({ ...current, buffer: event.target.value === "custom" ? { mode: "custom", percent: 0 } : event.target.value === "none" ? { mode: "none" } : { mode: "default" } }))}>
            <option value="default">Default</option><option value="none">None</option><option value="custom">Custom</option>
          </Dropdown>{row.buffer.mode === "custom" && <input aria-label={`Buffer Percent ${index + 1}`} type="number" min="0" max="1000" step="any" value={row.buffer.percent} {...at("buffer")} onChange={(event) => change(row.key, (current) => ({ ...current, buffer: { mode: "custom", percent: Number(event.target.value) } }))} />}</div>
            : row.buffer.mode === "default" ? <T id="associated-items.default-percent" values={{ percent: settings.defaults.pullListBufferPercent }}>{"Default ({percent}%)"}</T> : row.buffer.mode === "none" ? <T id="associated-items.none">None</T> : `${row.buffer.percent}%`}
            {editing && row.buffer.mode === "default" && <small><T id="associated-items.default-percent" values={{ percent: settings.defaults.pullListBufferPercent }}>{"Default ({percent}%)"}</T></small>}</td>
          {editing && <td><Button type="button" variant="outline" onClick={() => onDraft((current) => current.filter((other) => other.key !== row.key))}><T id="associated-items.remove">Remove</T></Button></td>}
        </tr>;
      })}
    </tbody></table></div>
    {/* The button wraps inside the card instead of running off it. */}
    {editing && <div className="inline-row associated-items-actions"><Button type="button" variant="outline" onClick={() => onDraft((current) => [...current, emptyRow()])}><Plus size={16} aria-hidden="true" /><T id="associated-items.add">Add Associated Item</T></Button></div>}
  </Section>;
}
