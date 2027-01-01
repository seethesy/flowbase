import { useState } from "react";
import { ListPlus, MoreHorizontal, Plus, X } from "lucide-react";
import {
  addFromPullList, NOT_DECIDED, rentalDecided, rentalProviderLabels, rentalProviders, RENTAL_DIVISION_MAX, RUN_OF_SHOW_MAX,
  type BeoContent, type RentalDivisionRow, type RentalLine, type RunOfShowRow,
} from "../../../shared/beo";
import { formatBusinessTime } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { Button } from "../../components/shared";
import { ReorderList } from "../../components/shared/reorder-list";
import { TimeInput } from "../../components/shared/time-input";
import { usePhone } from "../../components/shared/use-phone";
import { RoundCheck } from "../../components/ui/round-check";
import { PhoneAdd, PhoneRow, RowSheet, SheetActions, SheetField } from "../sales/structured-editor/editor-chrome";
import "./beo-row-lists.css";

// The rows of a BEO's Run of the Show and Rental Division List, put in order by their
// handles. They change the document in the editor, which its Save keeps. On a phone a
// row opens a sheet with its fields.

const move = <Row,>(rows: readonly Row[], index: number, by: number) => {
  const next = [...rows];
  next.splice(index + by, 0, ...next.splice(index, 1));
  return next;
};
const inOrderOf = <Row extends { id: string }>(rows: readonly Row[], ids: readonly string[]) => ids.flatMap((id) => rows.find((row) => row.id === id) ?? []);
// What the rows' fields and buttons need of the list they are in.
type RowsProps<Row> = { rows: readonly Row[]; editable: boolean; onChange: (rows: Row[]) => void };

const timeWords = <T id="beo-schedule.beo-schedule.time">Time</T>;
const cueWords = <T id="beo-schedule.beo-schedule.cue">Cue</T>;
const ownerWords = <T id="beo-schedule.beo-schedule.owner">Owner</T>;
const notesWords = <T id="beo-schedule.beo-schedule.notes">Notes</T>;

function useRows<Row extends { id: string }>({ rows, onChange }: RowsProps<Row>) {
  const [sheet, setSheet] = useState<string | null>(null);
  return {
    sheet: rows.find((row) => row.id === sheet) ?? null,
    open: setSheet,
    set: (id: string, change: Partial<Row>) => onChange(rows.map((row) => (row.id === id ? { ...row, ...change } : row))),
    remove: (id: string) => { setSheet(null); onChange(rows.filter((row) => row.id !== id)); },
    actions: (row: Row) => (
      <SheetActions onDone={() => setSheet(null)} move={{ index: rows.indexOf(row), count: rows.length, onMove: (by) => onChange(move(rows, rows.indexOf(row), by)) }}
        onRemove={() => { setSheet(null); onChange(rows.filter((one) => one !== row)); }} />
    ),
  };
}

export function RunOfShowRows(props: RowsProps<RunOfShowRow>) {
  const { rows, editable, onChange } = props;
  const phone = usePhone();
  const { sheet, open, set, remove, actions } = useRows(props);
  const add = () => {
    const row = { id: crypto.randomUUID(), time: null, cue: "", owner: "", notes: "" };
    onChange([...rows, row]);
    if (phone) open(row.id);
  };
  const full = !editable || rows.length >= RUN_OF_SHOW_MAX;
  const field = (row: RunOfShowRow, key: "cue" | "owner" | "notes", max: number, label?: string) => (
    <input aria-label={label} value={row[key]} maxLength={max} disabled={!editable} onChange={(event) => set(row.id, { [key]: event.target.value })} />
  );
  const time = (row: RunOfShowRow, label: string) => <TimeInput compact aria-label={label} value={row.time ?? ""} disabled={!editable} onChange={(event) => set(row.id, { time: event.target.value || null })} />;
  const none = rows.length === 0 && <p className="doc-card-hint"><T id="beo-schedule.beo-schedule.no-cues-yet">No cues yet.</T></p>;
  const later = <T id="beo-schedule.beo-schedule.time-to-be-set">Time to Be Set</T>;
  if (phone)
    return (
      <div className="beo-rows" data-testid="beo-run-of-show">
        {none}
        <ol className="doc-phone-rows" aria-label="Run of the Show">
          {rows.map((row, index) => (
            <PhoneRow key={row.id} name={row.cue || "—"} label={row.cue || `cue ${index + 1}`} end={row.time ? formatBusinessTime(row.time) : <span className="muted">{later}</span>}
              under={(row.owner || row.notes) && <span className="doc-phone-row-under">{[row.owner, row.notes].filter(Boolean).join(" · ")}</span>}
              onOpen={editable ? () => open(row.id) : undefined} />
          ))}
        </ol>
        {editable && <PhoneAdd disabled={full} onClick={add}><T id="beo-schedule.beo-schedule.add-cue">Add Cue</T></PhoneAdd>}
        {sheet && (
          <RowSheet title={sheet.cue || <T id="beo-schedule.beo-schedule.new-cue">New Cue</T>} onClose={() => open(null)} actions={actions(sheet)}>
            <SheetField label={timeWords}>{time(sheet, "Time")}</SheetField>
            <SheetField label={cueWords}>{field(sheet, "cue", 300)}</SheetField>
            <SheetField label={ownerWords}>{field(sheet, "owner", 200)}</SheetField>
            <SheetField label={notesWords}>{field(sheet, "notes", 1000)}</SheetField>
          </RowSheet>
        )}
      </div>
    );
  return (
    <div className="beo-rows beo-rows--show" data-testid="beo-run-of-show">
      {none || (
        <div className="beo-rows-line beo-rows-head" aria-hidden="true">
          <span /><span>{timeWords}</span><span>{cueWords}</span><span>{ownerWords}</span><span>{notesWords}</span><span />
        </div>
      )}
      <ReorderList rows={rows.map((row, index) => ({ ...row, name: row.cue || `Cue ${index + 1}` }))} label="Run of the Show" fixed={!editable} rowProps={() => ({ className: "beo-rows-line" })}
        onReorder={async (ids) => { onChange(inOrderOf(rows, ids)); return true; }}>
        {(row, handle) => {
          const at = rows.findIndex((one) => one.id === row.id) + 1;
          return (
            <>
              <span className="beo-rows-handle">{handle}</span>
              {time(row, `Time for Cue ${at}`)}
              {field(row, "cue", 300, `Cue ${at}`)}
              {field(row, "owner", 200, `Owner of Cue ${at}`)}
              {field(row, "notes", 1000, `Notes for Cue ${at}`)}
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove Cue ${at}`} disabled={!editable} onClick={() => remove(row.id)}><X size={14} aria-hidden /></Button>
            </>
          );
        }}
      </ReorderList>
      <div className="beo-rows-adds">
        <Button variant="ghost" disabled={full} onClick={add}><Plus size={14} aria-hidden /><T id="beo-schedule.beo-schedule.add-cue">Add Cue</T></Button>
      </div>
    </div>
  );
}

const itemWords = <T id="beo-rentals.item">Item</T>;
const quantityWords = <T id="beo-rentals.quantity">Qty</T>;
const undecided = <T id="beo-rentals.not-decided">Not Decided</T>;
const newLine = (): RentalLine => ({ id: crypto.randomUUID(), kind: "line", item: "", quantity: "", company: false, client: false, venue: false, notes: "", pullLineId: null });
const providersOf = (line: RentalLine) => rentalProviders.filter((one) => line[one]).map((one) => rentalProviderLabels[one]).join(", ") || NOT_DECIDED;

export function RentalDivisionRows(props: RowsProps<RentalDivisionRow> & { pullTables: BeoContent["pullTables"] }) {
  const { rows, editable, onChange, pullTables } = props;
  const phone = usePhone();
  const { sheet, open, set, remove, actions } = useRows(props);
  const everyRentalHint = useCopy("beo-rentals.pull-list.all-here", "Every rental on the pull list is here.");
  const noRentalsHint = useCopy("beo-rentals.pull-list.none", "The event's pull list has no rentals yet.");
  const add = (row: RentalDivisionRow) => {
    onChange([...rows, row]);
    if (phone) open(row.id);
  };
  const full = !editable || rows.length >= RENTAL_DIVISION_MAX;
  const withRentals = editable ? addFromPullList(rows, pullTables) : rows;
  const noneNew = withRentals.length === rows.length;
  const hasRentals = pullTables.some(({ list, sections }) => list === "rental" && sections.some((section) => section.lines.length > 0));
  const text = (row: RentalDivisionRow, key: "item" | "quantity" | "notes", max: number, label?: string) => (
    <input aria-label={label} value={(row as RentalLine)[key]} maxLength={max} disabled={!editable} onChange={(event) => set(row.id, { [key]: event.target.value })} />
  );
  const none = rows.length === 0 && <p className="doc-card-hint"><T id="beo-rentals.none">Nothing on the list yet.</T></p>;
  const pullListHint = editable && noneNew && <span className="muted beo-rows-hint">{hasRentals ? everyRentalHint : noRentalsHint}</span>;
  const fromPullList = <T id="beo-rentals.add-from-pull-list">Add From Pull List</T>;
  const addItem = <T id="beo-rentals.add-item">Add Item</T>;
  const addHeading = <T id="beo-rentals.add-heading">Add Heading</T>;
  const heading = (): RentalDivisionRow => ({ id: crypto.randomUUID(), kind: "heading", item: "" });
  if (phone)
    return (
      <div className="beo-rows">
        {none}
        <ol className="doc-phone-rows" aria-label="Rental Division List">
          {rows.map((row, index) => {
            const name = row.item || (row.kind === "heading" ? `heading ${index + 1}` : `item ${index + 1}`);
            if (row.kind === "heading")
              return (
                <li key={row.id} className="doc-phone-group beo-rows-group">
                  <h4>{row.item || "—"}</h4>
                  {editable && <button type="button" className="doc-phone-more" aria-label={`More for ${name}`} onClick={() => open(row.id)}><MoreHorizontal size={18} aria-hidden /></button>}
                </li>
              );
            return (
              <PhoneRow key={row.id} name={row.item || "—"} label={name} end={row.quantity} onOpen={editable ? () => open(row.id) : undefined}
                under={<span className="doc-phone-row-under">{[providersOf(row), row.notes].filter(Boolean).join(" · ")}</span>} />
            );
          })}
        </ol>
        {editable && (
          <div className="beo-rows-phone-adds">
            <PhoneAdd disabled={full} onClick={() => add(newLine())}>{addItem}</PhoneAdd>
            <PhoneAdd disabled={full} onClick={() => add(heading())}>{addHeading}</PhoneAdd>
            <PhoneAdd disabled={full || noneNew} onClick={() => onChange([...withRentals])}>{fromPullList}</PhoneAdd>
            {pullListHint}
          </div>
        )}
        {sheet && (
          <RowSheet title={sheet.item || (sheet.kind === "heading" ? <T id="beo-rentals.new-heading">New Heading</T> : <T id="beo-rentals.new-item">New Item</T>)} onClose={() => open(null)} actions={actions(sheet)}>
            <SheetField label={sheet.kind === "heading" ? <T id="beo-rentals.heading">Heading</T> : itemWords}>{text(sheet, "item", 300)}</SheetField>
            {sheet.kind === "line" && (
              <>
                <SheetField label={quantityWords}>{text(sheet, "quantity", 60)}</SheetField>
                <fieldset className="beo-rows-providers">
                  <legend><T id="beo-rentals.provided-by">Provided By</T></legend>
                  {rentalProviders.map((one) => (
                    <label key={one}><RoundCheck checked={sheet[one]} onChange={(event) => set(sheet.id, { [one]: event.target.checked })} />{rentalProviderLabels[one]}</label>
                  ))}
                </fieldset>
                <SheetField label={notesWords}>{text(sheet, "notes", 1000)}</SheetField>
              </>
            )}
          </RowSheet>
        )}
      </div>
    );
  return (
    <div className="beo-rows beo-rows--rentals">
      {none || (
        <div className="beo-rows-line beo-rows-head" aria-hidden="true">
          <span /><span>{itemWords}</span><span>{quantityWords}</span>{rentalProviders.map((one) => <span key={one} className="beo-rows-check">{rentalProviderLabels[one]}</span>)}<span>{notesWords}</span><span />
        </div>
      )}
      <ReorderList label="Rental Division List" fixed={!editable} rows={rows.map((row, index) => ({ ...row, name: row.item || (row.kind === "heading" ? `Heading ${index + 1}` : `Item ${index + 1}`), heading: row.kind === "heading" }))}
        rowProps={(row) => ({ className: `beo-rows-line${row.kind === "heading" ? " beo-rows-line--heading" : ""}` })}
        onReorder={async (ids) => { onChange(inOrderOf(rows, ids)); return true; }}>
        {(row, handle) => {
          const at = rows.findIndex((one) => one.id === row.id) + 1;
          const line = row.kind === "line" ? row : null;
          return (
            <>
              <span className="beo-rows-handle">{handle}</span>
              {text(row, "item", 300, line ? `Item ${at}` : `Heading ${at}`)}
              {line && (
                <>
                  {text(row, "quantity", 60, `Quantity of ${row.name}`)}
                  {rentalProviders.map((one) => (
                    <span key={one} className="beo-rows-check">
                      <RoundCheck aria-label={`${rentalProviderLabels[one]} Provides ${row.name}`} checked={line[one]} disabled={!editable} onChange={(event) => set(row.id, { [one]: event.target.checked })} />
                    </span>
                  ))}
                  {!rentalDecided(line) && <small className="muted beo-rows-undecided">{undecided}</small>}
                  {text(row, "notes", 1000, `Notes for ${row.name}`)}
                </>
              )}
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${row.name}`} disabled={!editable} onClick={() => remove(row.id)}><X size={14} aria-hidden /></Button>
            </>
          );
        }}
      </ReorderList>
      <div className="beo-rows-adds">
        <Button variant="ghost" disabled={full} onClick={() => add(newLine())}><Plus size={14} aria-hidden />{addItem}</Button>
        <Button variant="ghost" disabled={full} onClick={() => add(heading())}><Plus size={14} aria-hidden />{addHeading}</Button>
        <Button variant="outline" disabled={full || noneNew} onClick={() => onChange([...withRentals])}><ListPlus size={14} aria-hidden />{fromPullList}</Button>
        {pullListHint}
      </div>
    </div>
  );
}
