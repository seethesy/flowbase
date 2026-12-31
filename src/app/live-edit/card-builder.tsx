import { Stepper } from "./inspector-controls";
import { Dropdown } from "../../components/ui/Dropdown";
import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from "lucide-react";
import { fieldDef, fieldRegistry, readableFields, sourceKeys, type FieldDef, type SourceKey } from "../../../shared/fields";
import {
  cardConfigSchema,
  MAX_CARD_ROWS,
  operatorsFor,
  type CardConfig,
  type BoxGrid,
  type CardFilter,
  contentBoxKinds,
  layoutItemGone,
  listOnlyFields,
  textVariants,
} from "../../../shared/layout";
import { InspectorCheck } from "./inspector-tabs";
import { boxGridOf } from "../../../shared/page-grid";
import { Button } from "../../components/ui/button";
import { RoundCheck } from "../../components/ui/round-check";
import { CustomCard } from "../../components/custom-card";
import { addFieldBox, addTextBox, emptyBoxGrid, variantNames } from "./box-editor";
import { ColumnPicker } from "./column-picker";
import { usePermissions } from "../permissions";
import { cardSourceKey } from "../../../shared/card-source";
import { pickerSource, recordOwnPage, recordPickerDetailPath, recordPickerNouns, recordPickerOffered } from "../../../shared/record-picker";
import { RecordPicker } from "../../components/record-picker";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../queryClient";
import { cardsApi } from "../../services/layout";


// An organizer's settings, shown in the inspector's Content tab
// (there is no card builder drawer): its Title and Show header,
// Shows (the source), Columns or Fields, Which rows (filters, sort,
// rows) and a live preview. A Table's Columns list is a built-in table's,
// a Fields organizer's fields are its boxes; there is no
// "Display as". A Card or Note organizer has only its
// title and "+ Add" for content. Edit chrome: its wording isn't wrapped in <T>.

// The content a Card or Note organizer holds.
export const organizerContentKinds = ["heading", "text", "button", "list"] as const satisfies readonly (typeof contentBoxKinds)[number][];

// "+ Add heading" on a card that has none.
// "+ Add heading" starts from this (not the retired placeholder "Heading").
export const NEW_HEADING = "New Heading";

// Rows the preview shows at most.
const PREVIEW_ROWS = 3;

const operatorNames: Record<string, string> = {
  is: "is",
  is_not: "is not",
  contains: "contains",
  before: "before",
  after: "after",
  within_days: "within next N days",
  is_me: "is me",
  is_empty: "is empty",
};

export { cardSourceKey };

// Switching a card's source: columns, boxes, filters and sort whose
// field the new source also has stay; the rest are dropped and named.
export function switchCardSource(
  card: CardConfig,
  next: CardConfig["source"],
  recordSource: SourceKey | null,
): { card: CardConfig; dropped: string[] } {
  const from = cardSourceKey(card, recordSource);
  const to = cardSourceKey({ ...card, source: next }, recordSource);
  const dropped: string[] = [];
  const keeps = (field: string) => {
    const ok = Boolean(to && fieldDef(to, field));
    const label = (from && fieldDef(from, field)?.label) ?? field;
    if (!ok && !dropped.includes(label)) dropped.push(label);
    return ok;
  };
  const filters = card.filters.filter((filter) => {
    if (!keeps(filter.field)) return false;
    const def = fieldDef(to!, filter.field)!;
    return Boolean(def.filterable) && operatorsFor(def.type).includes(filter.op);
  });
  const sort = card.sort && keeps(card.sort.field) && fieldDef(to!, card.sort.field)?.sortable ? card.sort : undefined;
  const display: CardConfig["display"] =
    card.display.type === "table"
      ? { type: "table", columns: card.display.columns.filter((column) => keeps(column.key)) }
      : (() => {
          const container = boxGridOf(card.display);
          return { type: "boxes", ...container, boxes: container.boxes.filter((box) => box.kind !== "field" || keeps(box.field!)) };
        })();
  return { card: { ...card, source: next, filters, sort, display }, dropped };
}

// The fields a card shows, in order: a table's columns, or a boxes
// card's field boxes (text boxes and deleted boxes aren't fields).
export function pickedFields(card: CardConfig): string[] {
  if (card.display.type === "table") return card.display.columns.map((column) => column.key);
  return card.display.boxes.filter((box) => box.kind === "field" && !layoutItemGone(box)).map((box) => box.field!);
}

// The card with exactly these fields, in this order. Columns keep their saved
// widths and boxes their places; a newly picked field joins at the end.
export function withPickedFields(card: CardConfig, keys: string[]): CardConfig {
  if (card.display.type === "table") {
    const columns = card.display.columns;
    return { ...card, display: { type: "table", columns: keys.map((key) => columns.find((column) => column.key === key) ?? { key }) } };
  }
  return { ...card, display: { type: "boxes", ...pickFieldBoxes(boxGridOf(card.display), keys) } };
}

// A boxes grid with exactly these fields (a Fields organizer, and a
// record page's field card): an unpicked field's cell is left empty; a picked
// one goes into the first empty cell, or a new row at the bottom.
export function pickFieldBoxes(current: BoxGrid, keys: string[]): BoxGrid {
  const wanted = new Set(keys);
  let container: BoxGrid = { ...current, boxes: current.boxes.filter((box) => box.kind !== "field" || layoutItemGone(box) || wanted.has(box.field!)) };
  const placed = new Set(container.boxes.filter((box) => box.kind === "field" && !layoutItemGone(box)).map((box) => box.field!));
  for (const key of keys) if (!placed.has(key)) container = addFieldBox(container, key);
  return container;
}

// Switching Table | Boxes carries the picked fields over.
export function switchDisplay(card: CardConfig, type: CardConfig["display"]["type"]): CardConfig {
  if (card.display.type === type) return card;
  const keys = pickedFields(card);
  return type === "table"
    ? { ...card, display: { type: "table", columns: keys.map((key) => ({ key })) } }
    : { ...card, display: { type: "boxes", ...keys.reduce<BoxGrid>((container, key) => addFieldBox(container, key), emptyBoxGrid()) } };
}

// Why a card's settings aren't applied yet, or null when they
// are complete. A card may have no heading.
export function cardSaveProblem(card: CardConfig, source: SourceKey | null): string | null {
  // A Card or Note organizer holds content; it has no fields or source to pick.
  if (card.organizer) return cardConfigSchema.safeParse(card).success ? null : "Finish the organizer's settings.";
  if (!source) return "Choose a source for this card.";
  if (!pickedFields(card).length) return "Pick at least one field to show.";
  if (!cardConfigSchema.safeParse(card).success) return "Finish the card's settings: a filter may be missing its value.";
  return null;
}

// One field picker for both displays (one list with drag
// handles, checkboxes and, for boxes, "Show label ✓"): the picked fields in
// their order with handles and arrows, then search and the rest (not
// on a field card, whose "+ Add a field" adds).
export function FieldPicker({
  fields,
  picked,
  noun,
  onChange,
  labels,
  more = true,
}: {
  more?: boolean;
  fields: FieldDef[];
  picked: string[];
  noun: "columns" | "fields";
  onChange: (keys: string[]) => void;
  // A boxes card: each field's label shown or hidden.
  labels?: { shown: (key: string) => boolean; set: (key: string, shown: boolean) => void };
}) {
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const term = search.trim().toLowerCase();
  const label = (key: string) => fields.find((field) => field.key === key)?.label ?? key;
  // A table's required column stays (the row's name); a box card's fields can
  // all go.
  const required = (key: string) => noun === "columns" && Boolean(fields.find((field) => field.key === key)?.required);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= picked.length) return;
    const next = [...picked];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };
  const rest = fields.filter((field) => !picked.includes(field.key) && (!term || field.label.toLowerCase().includes(term)));
  return (
    <div className="layout-field-picker">
      {picked.length > 0 && (
        <ol className="layout-field-picked" aria-label={`Shown ${noun === "columns" ? "Columns" : "Fields"}, in Order`}>
          {picked.map((key, index) => (
            <li
              key={key}
              draggable
              onDragStart={() => setDragging(key)}
              onDragOver={(event) => {
                if (dragging) event.preventDefault();
              }}
              onDrop={() => {
                if (dragging && dragging !== key) move(picked.indexOf(dragging), index);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              className={dragging === key ? "dragging" : undefined}
            >
              <span className="layout-drag" aria-hidden="true"><GripVertical size={14} /></span>
              <span className="layout-field-order" aria-hidden="true">{index + 1}</span>
              <label>
                <RoundCheck
                  checked
                  disabled={required(key)}
                  aria-label={`Show ${label(key)}`}
                  onChange={() => onChange(picked.filter((other) => other !== key))}
                />
                {label(key)}
              </label>
              {labels && (
                // "Show label", not a bare "Label".
                <label className="layout-field-label-toggle" title="Show this field's label">
                  <RoundCheck checked={labels.shown(key)} aria-label={`Show the Label of ${label(key)}`} onChange={(event) => labels.set(key, event.target.checked)} />
                  Show Label
                </label>
              )}
              <span className="layout-column-moves">
                <button type="button" aria-label={`Move ${label(key)} Up`} disabled={index === 0} onClick={() => move(index, index - 1)}>
                  <ArrowUp size={12} />
                </button>
                <button type="button" aria-label={`Move ${label(key)} Down`} disabled={index === picked.length - 1} onClick={() => move(index, index + 1)}>
                  <ArrowDown size={12} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {more && <>
      <input type="search" aria-label="Search Fields" placeholder="Search fields…" value={search} onChange={(event) => setSearch(event.target.value)} />
      <ul className="layout-field-options" aria-label="More Fields">
        {rest.map((field) => (
          <li key={field.key}>
            <label>
              <RoundCheck checked={false} aria-label={`Show ${field.label}`} onChange={() => onChange([...picked, field.key])} />
              {field.label}
            </label>
          </li>
        ))}
        {!rest.length && <li className="muted">{term ? "No field matches." : "Every field is shown."}</li>}
      </ul>
      </>}
    </div>
  );
}

// A Fields organizer's Which record, off its source's record page:
// People pick one (each viewer, with the record picker) or Always the same one
// (the record the Admin picks here). Choosing Always the same one applies once
// a record is picked.
function WhichRecord({ source, record, onChange }: { source: SourceKey; record: string | undefined; onChange: (record: string | undefined) => void }) {
  const [fixing, setFixing] = useState(false);
  const mode = record || fixing ? "fixed" : "pick";
  const name = `which-record-${source}`;
  const picked = useQuery({
    queryKey: ["layout-card-fixed", source, record],
    queryFn: () => cardsApi.rows(recordPickerDetailPath(source, record!, []), true),
    enabled: Boolean(record),
  }, queryClient);
  return (
    <fieldset className="layout-which-record">
      <legend>Which Record</legend>
      <label className="layout-which-record__option">
        <input type="radio" name={name} checked={mode === "pick"} onChange={() => { setFixing(false); onChange(undefined); }} />
        People Pick One
      </label>
      <small className="layout-field-help">{`Each viewer picks ${recordPickerNouns[source]}; their pick is remembered.`}</small>
      <label className="layout-which-record__option">
        <input type="radio" name={name} checked={mode === "fixed"} onChange={() => setFixing(true)} />
        Always the Same One
      </label>
      {mode === "fixed" && (
        <>
          <RecordPicker source={source} value={record ?? null} picked={picked.data?.[0] ?? null} onPick={(id) => onChange(id)} label="Record" />
          {!record && <small className="layout-field-help">Pick the record everyone sees here.</small>}
        </>
      )}
    </fieldset>
  );
}

// The Content tab's one "+ Add": the source's fields not shown
// yet and, on a boxes card, Heading, Text and Note. The card's grid itself is
// edited in its Layout tab and on the canvas.
export function AddMenu({
  fields,
  texts,
  onField,
  onText,
  kinds = textVariants,
  label = "+ Add",
  menuLabel = "Add to this card",
}: {
  // A field card's "+ Add a field" and "+ Add text".
  label?: string;
  menuLabel?: string;
  fields: FieldDef[];
  texts: boolean;
  onField: (key: string) => void;
  onText: (variant: (typeof contentBoxKinds)[number]) => void;
  // The content kinds offered (a Card's Heading, Text, Button, List).
  kinds?: readonly (typeof contentBoxKinds)[number][];
}) {
  const [open, setOpen] = useState(false);
  if (!fields.length && !texts) return null;
  const pick = (action: () => void) => {
    setOpen(false);
    action();
  };
  return (
    <div className="layout-add-menu">
      <Button variant="outline" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        {label}
      </Button>
      {open && (
        <div className="layout-add-menu__list" role="menu" aria-label={menuLabel} onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          setOpen(false);
        }}>
          {fields.length > 0 && <span className="layout-add-menu__group">Fields</span>}
          {fields.map((field) => (
            <button key={field.key} type="button" role="menuitem" onClick={() => pick(() => onField(field.key))}>
              {field.label}
            </button>
          ))}
          {texts && <span className="layout-add-menu__group">Text</span>}
          {texts &&
            kinds.map((variant) => (
              <button key={variant} type="button" role="menuitem" onClick={() => pick(() => onText(variant))}>
                {variantNames[variant]}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// A card's Content tab in the inspector (it replaces the old card
// builder drawer): Heading, Shows (the source), Display as,
// Fields, Which rows and a live preview, and Reset card for a built-in card.
// Every complete change applies at once (Undo takes it back); an unfinished
// one (a filter without its value) waits, and says what is missing.
export function CardContent({
  card: applied,
  recordSource,
  record = null,
  lockSource = false,
  onReset,
  onChange,
  titleOptions,
}: {
  card: CardConfig;
  // The record page's source, for "This record" and related lists.
  recordSource: SourceKey | null;
  // The record on screen, for the preview's rows.
  record?: { source: SourceKey; id: string } | null;
  // A built-in card: its heading and source stay the card's own.
  lockSource?: boolean;
  // "Reset card": back to the built-in card's code default.
  onReset?: () => void;
  onChange: (card: CardConfig) => void;
  // An organizer's required title, shown or hidden on the page, and
  // why a title can't be used (another organizer has it).
  titleOptions?: { shown: boolean; onShown: (shown: boolean) => void; taken: (title: string) => boolean };
}) {
  const { actor } = usePermissions();
  const [card, setCard] = useState<CardConfig>(applied);
  // The card as last applied: a change from outside (Undo, another card
  // selected) replaces the draft.
  const [seen, setSeen] = useState(applied);
  if (seen !== applied && JSON.stringify(seen) !== JSON.stringify(applied)) {
    setSeen(applied);
    setCard(applied);
  }
  // What the last source switch dropped.
  const [dropped, setDropped] = useState<string[]>([]);
  const source = cardSourceKey(card, recordSource);
  // On a record's own page, not the fields that type keeps for its lists.
  const fields = source && actor ? readableFields(actor, source).filter((field) => source !== recordSource || !listOnlyFields[source]?.includes(field.key)) : [];
  const update = (changed: CardConfig) => {
    // The old picker switch is retired; Always the same one's
    // record goes with a Fields organizer over a main list, off its record page.
    const next: CardConfig = { ...changed };
    delete next.picker;
    if (!recordPickerOffered(next, recordSource)) delete next.record;
    setCard(next);
    if (cardSaveProblem(next, cardSourceKey(next, recordSource)) === null) {
      const parsed = cardConfigSchema.parse(next);
      setSeen(parsed);
      onChange(parsed);
    }
  };
  const set = (patch: Partial<CardConfig>) => update({ ...card, ...patch });
  const sourceValue =
    card.source.type === "list" ? `list:${card.source.list}` : card.source.type === "related" ? `related:${card.source.relation}` : "record";
  const changeSource = (value: string) => {
    const [type, key] = value.split(":");
    const next: CardConfig["source"] =
      type === "list" ? { type: "list", list: key as SourceKey } : type === "related" ? { type: "related", relation: key } : { type: "record" };
    const switched = switchCardSource(card, next, recordSource);
    update(switched.card);
    setDropped(switched.dropped);
  };
  const setFilter = (index: number, filter: CardFilter) =>
    set({ filters: card.filters.map((current, i) => (i === index ? filter : current)) });
  const problem = cardSaveProblem(card, source);
  const isList = card.source.type !== "record";
  const container = card.display.type === "boxes" ? boxGridOf(card.display) : emptyBoxGrid();
  const setBoxes = (next: BoxGrid) => set({ display: { type: "boxes", ...next } });
  const picked = pickedFields(card);
  const relations = recordSource ? (fieldRegistry[recordSource].relations ?? []) : [];
  const labels = card.display.type === "boxes"
    ? {
        shown: (key: string) => !container.boxes.find((box) => box.kind === "field" && box.field === key && !layoutItemGone(box))?.labelHidden,
        set: (key: string, shown: boolean) =>
          setBoxes({ ...container, boxes: container.boxes.map((box) => (box.kind === "field" && box.field === key ? { ...box, labelHidden: shown ? undefined : true } : box)) }),
      }
    : undefined;
  const addable = fields.filter((field) => !picked.includes(field.key));
  const contentOnly = Boolean(card.organizer);
  // A Fields organizer over a main list of records shows one record
  // (Which record, or its record page's own); its boxes on the canvas show it.
  const oneRecord = pickerSource(card) !== null;
  const titleError = !card.title.trim()
    ? "Enter a title. Save Changes is refused until this organizer has one."
    : titleOptions?.taken(card.title)
      ? `Another organizer is named “${card.title.trim()}”. Give this one its own name.`
      : "";
  return (
    <div className="layout-card-content" role="group" aria-label="Card Content">
      {lockSource ? (
        <p className="layout-scope-note">
          A built-in card: what it shows stays as it is. Choose its fields, filters, sort and rows.
        </p>
      ) : (
        // Every organizer has a title: required, and it can be hidden.
        <div className="layout-card-heading">
          <label className="form-field">
            <span>Title</span>
            <input
              value={card.title}
              maxLength={120}
              required
              aria-invalid={titleError ? true : undefined}
              aria-describedby={titleError ? "organizer-title-error" : undefined}
              onChange={(event) => set({ title: event.target.value })}
            />
          </label>
          {titleError && (
            <p className="live-copy-error" id="organizer-title-error" role="alert">
              {titleError}
            </p>
          )}
          {titleOptions && <InspectorCheck label="Show Header" checked={titleOptions.shown} onChange={titleOptions.onShown} />}
        </div>
      )}
      {contentOnly ? (
        <fieldset className="layout-card-fields">
          <legend>Content</legend>
          {/* content goes into the organizer's first empty cell, else a new row at its bottom. */}
          <AddMenu fields={[]} texts kinds={organizerContentKinds} onField={() => undefined} onText={(variant) => setBoxes(addTextBox(container, variant))} />
        </fieldset>
      ) : (
      <>
      <label className="form-field">
        <span>Shows</span>
        <Dropdown value={sourceValue} disabled={lockSource} onChange={(event) => changeSource(event.target.value)} aria-label="Shows">
          {recordSource && (
            <optgroup label="This Record">
              <option value="record">This Record</option>
            </optgroup>
          )}
          {relations.length > 0 && (
            <optgroup label="Related List">
              {relations.map((relation) => (
                <option key={relation.key} value={`related:${relation.key}`}>
                  {relation.label}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Main List">
            {sourceKeys.filter((key) => !key.startsWith("settings-")).map((key) => (
              <option key={key} value={`list:${key}`}>
                {fieldRegistry[key].label}
              </option>
            ))}
          </optgroup>
        </Dropdown>
      </label>
      <small className="layout-field-help layout-field-help--below">Where the card's rows come from.</small>
      {dropped.length > 0 && (
        <p role="status" className="layout-scope-note">{`Not in this source, so dropped: ${dropped.join(", ")}.`}</p>
      )}
      {!lockSource && recordPickerOffered(card, recordSource) && (
        <WhichRecord source={pickerSource(card)!} record={card.record} onChange={(record) => set({ record })} />
      )}
      {recordOwnPage(card, recordSource) && <p className="layout-scope-note">Shows this page's record.</p>}
      {source && card.display.type === "table" && (
        // A Table's columns, in the same Columns list as a built-in
        // table's: check a "Not shown" one to add it. A column's own
        // settings are in its inspector: click its header on the page.
        <fieldset className="layout-card-fields">
          <legend>Columns</legend>
          <ColumnPicker source={source} columns={card.display.columns} onChange={(columns) => update({ ...card, display: { type: "table", columns } })} />
        </fieldset>
      )}
      {source && card.display.type === "boxes" && (
        <fieldset className="layout-card-fields">
          <legend>Fields</legend>
          <FieldPicker
            fields={fields}
            picked={picked}
            noun="fields"
            onChange={(keys) => update(withPickedFields(card, keys))}
            labels={labels}
          />
          {/* one "+ Add" for a field, text or other content; it goes into the first empty cell, or a new row. */}
          <AddMenu
            fields={addable}
            texts
            onField={(key) => update(withPickedFields(card, [...picked, key]))}
            onText={(variant) => setBoxes(addTextBox(container, variant))}
          />
        </fieldset>
      )}
      {/* a Fields organizer that shows one record has no Which rows. */}
      {isList && source && !oneRecord && (
        <fieldset className="layout-card-rows">
          <legend>Which Rows</legend>
          {card.filters.length > 0 && (
            <div className="layout-card-filters" role="group" aria-label="Filters">
              {card.filters.map((filter, index) => {
                const def = fieldDef(source, filter.field);
                const operators = def ? operatorsFor(def.type) : [];
                return (
                  <div key={index} className="layout-filter-row">
                    <Dropdown
                      aria-label="Filter Field"
                      value={filter.field}
                      onChange={(event) => {
                        const next = fieldDef(source, event.target.value)!;
                        setFilter(index, { field: next.key, op: operatorsFor(next.type)[0] });
                      }}
                    >
                      {fields
                        .filter((field) => field.filterable)
                        .map((field) => (
                          <option key={field.key} value={field.key}>
                            {field.label}
                          </option>
                        ))}
                    </Dropdown>
                    <Dropdown
                      aria-label="Filter Operator"
                      value={filter.op}
                      onChange={(event) => setFilter(index, { ...filter, op: event.target.value as CardFilter["op"] })}
                    >
                      {operators.map((op) => (
                        <option key={op} value={op}>
                          {operatorNames[op]}
                        </option>
                      ))}
                    </Dropdown>
                    {filter.op !== "is_me" && filter.op !== "is_empty" && (
                      def?.options && (filter.op === "is" || filter.op === "is_not") ? (
                        <Dropdown
                          aria-label="Filter Value"
                          value={String(filter.value ?? "")}
                          onChange={(event) => setFilter(index, { ...filter, value: event.target.value })}
                        >
                          <option value="">Choose…</option>
                          {Object.entries(def.options.labels).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </Dropdown>
                      ) : (
                        <input
                          aria-label="Filter Value"
                          type={filter.op === "within_days" || def?.type === "number" ? "number" : def?.type === "date" || def?.type === "datetime" ? "date" : "text"}
                          value={String(filter.value ?? "")}
                          onChange={(event) =>
                            setFilter(index, {
                              ...filter,
                              value: filter.op === "within_days" ? Number(event.target.value) : event.target.value,
                            })
                          }
                        />
                      )
                    )}
                    <button
                      type="button"
                      // Takes the filter off the card only.
                      className="layout-delete layout-delete--neutral"
                      aria-label="Remove Filter"
                      onClick={() => set({ filters: card.filters.filter((_, i) => i !== index) })}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {card.filters.length < 10 && fields.some((field) => field.filterable) && (
            <Button
              variant="outline"
              className="layout-add-filter"
              onClick={() => {
                const first = fields.find((field) => field.filterable)!;
                set({ filters: [...card.filters, { field: first.key, op: operatorsFor(first.type)[0] }] });
              }}
            >
              Add Filter
            </Button>
          )}
          <div className="layout-card-sort">
            <label className="form-field">
              <span>Sort By</span>
              <Dropdown
                aria-label="Sort By"
                value={card.sort?.field ?? ""}
                onChange={(event) =>
                  set({ sort: event.target.value ? { field: event.target.value, dir: card.sort?.dir ?? "asc" } : undefined })
                }
              >
                <option value="">No sort</option>
                {fields
                  .filter((field) => field.sortable)
                  .map((field) => (
                    <option key={field.key} value={field.key}>
                      {field.label}
                    </option>
                  ))}
              </Dropdown>
            </label>
            {card.sort && (
              <Dropdown
                aria-label="Sort Direction"
                value={card.sort.dir}
                onChange={(event) => set({ sort: { ...card.sort!, dir: event.target.value as "asc" | "desc" } })}
              >
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </Dropdown>
            )}
            <label className="form-field">
              <span>Rows</span>
              <Stepper label="Row Limit" min={1} max={MAX_CARD_ROWS} value={card.limit} onChange={(limit) => set({ limit })} />
            </label>
          </div>
        </fieldset>
      )}
      </>
      )}
      {problem && (
        <p className="live-copy-error" id="card-save-problem" role="status">
          {`Not applied yet: ${problem}`}
        </p>
      )}
      {!contentOnly && source && picked.length > 0 && !oneRecord && (
        <section className="layout-card-preview" aria-label="Preview">
          <h3>Preview</h3>
          <small className="layout-field-help">The first rows, as you see them.</small>
          <CustomCard card={{ ...card, limit: Math.min(card.limit, PREVIEW_ROWS) }} cardId="card-preview" record={record} preview />
        </section>
      )}
      {onReset && (
        <Button variant="ghost" onClick={onReset}>
          Reset Card
        </Button>
      )}
    </div>
  );
}
