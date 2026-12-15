import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { type AssociatedItem } from "../../../shared/associated-items";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { Button, ErrorText, Section } from "../../components/shared";
import { associatedItemsApi } from "../../services/associated-items";
import { useBusinessSettings } from "../../services/settings";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";

const emptyRow = (): AssociatedItem => ({ item: "", subitem: null, quantity: 1, basis: "event", perGuests: null, countOnce: false, buffer: { mode: "default" } });

export function AssociatedItemsSection({ source, id }: { source: "recipe" | "bar"; id: string }) {
  const { can } = usePermissions();
  const editable = can(source === "recipe" ? "recipes.write" : "inventory.write");
  const settings = useBusinessSettings();
  const saved = useResource(["associated-items", source, id], () => associatedItemsApi.list(source, id));
  const lookup = useResource(["master-item-lookup"], associatedItemsApi.lookup, { reference: true });
  const [rows, setRows] = useState<AssociatedItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (saved.data) setRows(saved.data.map((row) => ({ ...row }))); }, [saved.data]);
  const change = (index: number, update: (row: AssociatedItem) => AssociatedItem) =>
    setRows((current) => current.map((row, at) => at === index ? update(row) : row));
  const save = async () => {
    setError(""); setBusy(true);
    try {
      const result = await associatedItemsApi.save(source, id, rows);
      saved.replace(result);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  return <Section title={<T id="associated-items.title">Associated items</T>}>
    {saved.error && <ErrorText message={saved.error} />}
    <div style={{ maxHeight: 430, overflowY: "auto" }}><table className="stock-table"><thead><tr>
      <th><T id="associated-items.item">Item</T></th>
      <th><T id="associated-items.subitem">Subitem</T></th>
      <th><T id="associated-items.how-many">How many</T></th>
      <th><T id="associated-items.buffer">Buffer</T></th>
      {editable && <th><T id="associated-items.actions">Actions</T></th>}
    </tr></thead><tbody>
      {rows.map((row, index) => {
        const choice = lookup.data?.find((entry) => entry.item === row.item);
        const archived = saved.data?.find((entry) => entry.item === row.item)?.archived;
        return <tr key={index}>
          <td>{editable ? <Dropdown aria-label={`Item ${index + 1}`} value={row.item} onChange={(event) => change(index, (current) => ({ ...current, item: event.target.value, subitem: null }))}>
            <option value=""><T id="associated-items.pick-item">Pick an Item</T></option>
            {lookup.data?.map((entry) => <option key={entry.item} value={entry.item}>{entry.item}</option>)}
            {row.item && !choice && <option value={row.item}>{row.item}</option>}
          </Dropdown> : row.item}
          {archived && <span className="badge warning" role="status"><T id="associated-items.archived-warning">Archived Master Item or Subitem</T></span>}</td>
          <td>{choice?.hasSubitems ? editable ? <Dropdown aria-label={`Subitem ${index + 1}`} value={row.subitem ?? ""} onChange={(event) => change(index, (current) => ({ ...current, subitem: event.target.value || null }))}>
            <option value=""><T id="associated-items.each-event-picks">Each event picks</T></option>
            {choice.subitems.map((subitem) => <option key={subitem} value={subitem}>{subitem}</option>)}
          </Dropdown> : row.subitem ?? <T id="associated-items.each-event-picks">Each event picks</T> : "—"}</td>
          <td>{editable ? <div className="inline-row">
            <input aria-label={`Quantity ${index + 1}`} type="number" min="0.001" step="any" value={row.quantity} onChange={(event) => change(index, (current) => ({ ...current, quantity: Number(event.target.value) }))} />
            <Dropdown aria-label={`Basis ${index + 1}`} value={row.basis} onChange={(event) => change(index, (current) => ({ ...current, basis: event.target.value as AssociatedItem["basis"], perGuests: event.target.value === "guests" ? 50 : null }))}>
              <option value="event">per event</option><option value="guest">per guest</option><option value="guests">per X guests</option><option value="source_unit">{source === "recipe" ? "per serving" : "per stock unit"}</option>
            </Dropdown>
            {row.basis === "guests" && <input aria-label={`Guests per unit ${index + 1}`} type="number" min="1" step="1" value={row.perGuests ?? 50} onChange={(event) => change(index, (current) => ({ ...current, perGuests: Number(event.target.value) }))} />}
            <label><RoundCheck checked={row.countOnce} onChange={(event) => change(index, (current) => ({ ...current, countOnce: event.target.checked }))} /><T id="associated-items.count-once">Count once</T></label>
          </div> : <>{row.quantity} {row.basis === "guests" ? <T id="associated-items.per-guests" values={{ count: row.perGuests }}>{"per {count} guests"}</T> : row.basis === "source_unit" ? source === "recipe" ? <T id="associated-items.per-serving">per serving</T> : <T id="associated-items.per-stock-unit">per stock unit</T> : row.basis === "guest" ? <T id="associated-items.per-guest">per guest</T> : <T id="associated-items.per-event">per event</T>}{row.countOnce && <T id="associated-items.count-once"> Count once</T>}</>}</td>
          <td>{editable ? <div className="inline-row"><Dropdown aria-label={`Buffer ${index + 1}`} value={row.buffer.mode} onChange={(event) => change(index, (current) => ({ ...current, buffer: event.target.value === "custom" ? { mode: "custom", percent: 0 } : event.target.value === "none" ? { mode: "none" } : { mode: "default" } }))}>
            <option value="default">Default</option><option value="none">None</option><option value="custom">Custom</option>
          </Dropdown>{row.buffer.mode === "custom" && <input aria-label={`Buffer percent ${index + 1}`} type="number" min="0" max="1000" step="any" value={row.buffer.percent} onChange={(event) => change(index, (current) => ({ ...current, buffer: { mode: "custom", percent: Number(event.target.value) } }))} />}</div>
            : row.buffer.mode === "default" ? <T id="associated-items.default-percent" values={{ percent: settings.defaults.pullListBufferPercent }}>{"Default ({percent}%)"}</T> : row.buffer.mode === "none" ? <T id="associated-items.none">None</T> : `${row.buffer.percent}%`}
            {editable && row.buffer.mode === "default" && <small><T id="associated-items.default-percent" values={{ percent: settings.defaults.pullListBufferPercent }}>{"Default ({percent}%)"}</T></small>}</td>
          {editable && <td><Button type="button" variant="outline" onClick={() => setRows((current) => current.filter((_, at) => at !== index))}><T id="associated-items.remove">Remove</T></Button></td>}
        </tr>;
      })}
    </tbody></table></div>
    {/* the buttons wrap inside the card instead of running off it. */}
    {editable && <div className="inline-row associated-items-actions"><Button type="button" variant="outline" disabled={!saved.data} onClick={() => setRows((current) => [...current, emptyRow()])}><Plus size={16} aria-hidden="true" /><T id="associated-items.add">Add associated item</T></Button>
      <Button type="button" disabled={!saved.data || busy} onClick={() => void save()}><T id="associated-items.save">Save associated items</T></Button></div>}
    <ErrorText message={error} />
  </Section>;
}
