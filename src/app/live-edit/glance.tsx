import type { ReactNode } from "react";
import { canReadField, fieldRegistry, type SourceKey } from "../../../shared/fields";
import { glanceFields, glancePages, MAX_GLANCE_FIELDS } from "../../../shared/glance";
import { usePermissions } from "../permissions";
import { T } from "../copy";
import { FieldLabel, FieldValue } from "../../components/layout-fields";
import { usePageLayoutContext, type PageLayout } from "./layout-context";
import "./glance.css";
import { RoundCheck } from "../../components/ui/round-check";
import { fieldAvailable } from "../../../shared/field-availability";

// While the page is in Edit: the boxes that take a field's place under its label
// (one an Admin took off the strip still gets its boxes, after the others), and,
// under a field that is changed somewhere else, where.
export type GlanceEditing = { boxes: Record<string, ReactNode>; hints?: Record<string, ReactNode> };

export function AtAGlance({ source, row, values = {}, sublines = {}, labels = {}, editing }: {
  source: SourceKey; row: Record<string, unknown>;
  values?: Record<string, ReactNode>; sublines?: Record<string, ReactNode>;
  // A page's own name for a tile, where the record page calls the field
  // something else (the Staff page's Phone is the Mobile field).
  labels?: Record<string, ReactNode>;
  editing?: GlanceEditing | null;
}) {
  const layout = usePageLayoutContext();
  const { actor } = usePermissions();
  // A value of null means the record has no such fact (a consumable has no
  // rental price): its tile is left out and the others share the row.
  const chosen = glanceFields(source, layout?.doc?.glance);
  const boxes = editing?.boxes ?? {};
  const fields = [...chosen, ...Object.keys(boxes).filter((field) => !chosen.includes(field))]
    .filter((field) => actor && canReadField(actor, source, field) && values[field] !== null);
  return <GlanceTiles editing={Boolean(editing)} tiles={fields.map((field) => ({
    key: field,
    label: labels[field] ?? <FieldLabel source={source} field={field} />,
    value: values[field] ?? <FieldValue source={source} field={field} row={row} />,
    subline: sublines[field],
    boxes: boxes[field],
    hint: editing?.hints?.[field],
  }))} />;
}

// Whether the page's At a glance shows a field, so a card below it
// leaves that fact out instead of repeating it. Follows the Admin's choice of
// glance fields; a hidden or deleted glance shows none.
export function useInGlance(source: SourceKey): (field: string) => boolean {
  const layout = usePageLayoutContext();
  const block = layout?.doc?.blocks?.find((each) => each.id === "at-a-glance");
  if (block?.kind === "builtin" && (block.hidden || block.deleted || block.removed)) return () => false;
  const fields = glanceFields(source, layout?.doc?.glance);
  return (field) => fields.includes(field);
}
// The same, as a wrapper for a page whose cards are written outside the
// PageGrid's own render (it reads the grid's layout where it is drawn).
export function UnlessInGlance({ source, field, children }: { source: SourceKey; field: string; children: ReactNode }) {
  return useInGlance(source)(field) ? null : <>{children}</>;
}

// The tiles themselves, also for a page with no record source (the BEO page,
// the invoice and order list pages), which shows a
// fixed set. A record with fewer facts shows fewer tiles, which share the row.
export type GlanceTile = { key: string; label: ReactNode; value: ReactNode; subline?: ReactNode; boxes?: ReactNode; hint?: ReactNode };
export function GlanceTiles({ tiles, editing = false }: { tiles: readonly GlanceTile[]; editing?: boolean }) {
  return <section className="at-a-glance" aria-label="At a glance" data-editing={editing || undefined}>
    <h2 className="sr-only"><T id="glance.title">At a glance</T></h2>
    <div className="glance-tiles">
      {tiles.map((tile) => <div className="glance-tile" key={tile.key} data-glance={tile.key}>
        {/* the shared label and value looks; a status is its bubble. */}
        <small className="field-label">{tile.label}</small>
        {tile.boxes ? <div className="glance-boxes">{tile.boxes}</div> : <>
          <strong className="field-value">{tile.value}</strong>
          {tile.subline && <span>{tile.subline}</span>}
          {tile.hint && <span className="glance-hint">{tile.hint}</span>}
        </>}
      </div>)}
    </div>
  </section>;
}

export function GlanceContent({ layout }: { layout: PageLayout }) {
  const source = layout.record?.source ?? glancePages[layout.pageKey];
  if (!source) return null;
  const chosen = glanceFields(source, layout.doc?.glance);
  const set = (fields: readonly string[]) => layout.update((doc) => ({ ...doc, glance: [...fields] }));
  const options = fieldRegistry[source].fields.filter((field) => fieldAvailable(source, field.key));
  const move = (index: number, direction: number) => {
    const fields = [...chosen];
    [fields[index], fields[index + direction]] = [fields[index + direction], fields[index]];
    set(fields);
  };
  return <div className="glance-content">
    <p aria-live="polite">{chosen.length} of {MAX_GLANCE_FIELDS}</p>
    <ol>{chosen.map((field, index) => <li key={field}>
      <span>{options.find((option) => option.key === field)?.label ?? field}</span>
      <button type="button" aria-label={`Move ${field} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
      <button type="button" aria-label={`Move ${field} down`} disabled={index === chosen.length - 1} onClick={() => move(index, 1)}>↓</button>
      <button type="button" aria-label={`Remove ${field}`} onClick={() => set(chosen.filter((item) => item !== field))}>Remove</button>
    </li>)}</ol>
    <fieldset><legend>Fields</legend>{options.map((field) => <label key={field.key}>
      <RoundCheck checked={chosen.includes(field.key)}
        disabled={!chosen.includes(field.key) && chosen.length >= MAX_GLANCE_FIELDS}
        onChange={() => set(!chosen.includes(field.key) ? [...chosen, field.key] : chosen.filter((item) => item !== field.key))} />
      {field.label}
    </label>)}</fieldset>
  </div>;
}
