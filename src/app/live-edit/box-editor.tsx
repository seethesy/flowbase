import { DeleteLayoutButton, useDeletion } from "./layout-deletion";
import { defaultNoteEditRoles } from "../../../shared/notes";
import { Dropdown } from "../../components/ui/Dropdown";
import { X } from "lucide-react";
import { fieldDef, readableFields, type SourceKey } from "../../../shared/fields";
import { contentBoxKinds, layoutItemGone, type BoxGrid, type LayoutBox } from "../../../shared/layout";
import { usePermissions } from "../permissions";
import { variantNames } from "./text-variants";
import {
  inStack,
  newRow,
  type GridDoc,
  type GridResult,
  type Names,
  type Target,
} from "../../../shared/page-grid";
import { MAX_GRID_ROWS, MIN_ROW, SHARE_TOTAL } from "../../../shared/grid-tracks";
import {
  addBlock,
  boxGridDoc,
  emptyBoxGrid,
  emptySlots,
  fromBoxGridDoc,
} from "../../../shared/page-grid-edit";

// Adding and removing boxes on a card's inner grid: field boxes
// from the source's registry and free-text boxes (Heading, Text, Note). Edit
// chrome: its wording isn't wrapped in <T>.

export { variantNames };

// A fresh id that no box or block uses yet.
export function newBoxId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; ; n += 1) {
    const id = `${prefix}-${n}`;
    if (!used.has(id)) return id;
  }
}

// A card with no boxes yet: one column, one row.
export { emptyBoxGrid };

// A row new content goes into (a new row, or one that held nothing)
// starts at the least height, so it fits its content: a row still grows to
// fit what it holds, like Fit content.
export const FIT_BOX_ROW = MIN_ROW;

// Adds an element to a card's grid (addBlock); the row it lands in, when it
// held nothing before, fits its content.
export function addContentBlock<D extends GridDoc>(doc: D, block: D["blocks"][number], target: Target, names?: Names): GridResult<D> {
  const result = addBlock(doc, block, target, names);
  if (!result.ok) return result;
  const slot = result.outcome.moves[0]?.to;
  if (!slot || inStack(slot)) return result;
  const shared = doc.blocks.some((other) => other.id !== block.id && !other.removed && !other.deleted && other.y === slot.y);
  const row = result.doc.grid.rows[slot.y];
  if (shared || !row || row.height <= FIT_BOX_ROW) return result;
  const rows = result.doc.grid.rows.map((line, y) => (y === slot.y ? { ...line, height: FIT_BOX_ROW } : line));
  return { ...result, doc: { ...result.doc, grid: { ...result.doc.grid, rows } } };
}

// Puts a box on the card's grid: into the cell the Admin picked, or
// the first empty cell ("+ Add" always looks there first), or a new
// one-column row at the bottom. Unchanged when the grid is full (40 rows).
export function addBox(container: BoxGrid, box: LayoutBox, target?: Target): BoxGrid {
  const doc = boxGridDoc(container);
  const empty = emptySlots(doc)[0];
  const result = addContentBlock(doc, box, target ?? empty ?? "bottom");
  return result.ok ? fromBoxGridDoc(result.doc) : container;
}
// Content dropped on an organizer at its insertion line: a new
// one-column row before row `at` (the rows below move down one), fitting its
// content.
export function insertBoxRow(container: BoxGrid, box: LayoutBox, at: number): BoxGrid {
  const rows = [...container.grid.rows];
  if (rows.length >= MAX_GRID_ROWS) return addBox(container, box, "bottom");
  const y = Math.max(0, Math.min(at, rows.length));
  rows.splice(y, 0, newRow([SHARE_TOTAL], FIT_BOX_ROW));
  const moved = container.boxes.map((each) => (!each.removed && each.y >= y ? { ...each, y: each.y + 1 } : each));
  return { ...container, grid: { rows }, boxes: [...moved, { ...box, x: 0, y, w: 1, h: 1 }] };
}
export const fieldBox = (boxes: LayoutBox[], field: string): LayoutBox => ({
  id: newBoxId("field", boxes.map((box) => box.id)), kind: "field", field, x: 0, y: 0, w: 1, h: 1,
});
// New content's words: a Button its kind's name, a List two items.
// A Heading, Text or Note starts empty; its kind's name is only a
// hint while editing (contentPlaceholder), never saved, and an empty one
// shows nothing on the page.
export const defaultContentText = (kind: (typeof contentBoxKinds)[number]) =>
  kind === "list" ? "First item\nSecond item" : kind === "button" ? variantNames[kind] : "";
// An empty Note says how to write in it, so "Note" shows once, in its header.
export const contentPlaceholder = (kind: string) =>
  kind === "note" ? "Double-click to write" : kind === "heading" || kind === "text" ? variantNames[kind] : undefined;
// A note box's id is unique on the page too (it names its notes doc),
// so it carries a time stamp; every role may edit a new Note. its
// doc has no title of its own ("Note" is only the Title field's hint), so the
// organizer's header is its one name.
export const textBox = (boxes: LayoutBox[], kind: (typeof contentBoxKinds)[number]): LayoutBox => ({
  id: newBoxId(kind === "note" ? `note-${Date.now().toString(36)}` : kind, boxes.map((box) => box.id)), kind, text: defaultContentText(kind), x: 0, y: 0, w: 1, h: 1,
  ...(kind === "note" && { editRoles: [...defaultNoteEditRoles] }),
});
export const addFieldBox = (container: BoxGrid, field: string, target?: Target) =>
  addBox(container, fieldBox(container.boxes, field), target);
export const addTextBox = (container: BoxGrid, kind: (typeof contentBoxKinds)[number], target?: Target) =>
  addBox(container, textBox(container.boxes, kind), target);

// The Add field menu: readable fields not yet on the card.
export function AddFieldMenu({
  source,
  boxes,
  onAdd,
  allowedKeys,
}: {
  source: SourceKey;
  boxes: LayoutBox[];
  onAdd: (field: string) => void;
  allowedKeys?: readonly string[];
}) {
  const { actor } = usePermissions();
  const placed = new Set(boxes.flatMap((box) => (box.kind === "field" ? [box.field] : [])));
  const options = actor ? readableFields(actor, source).filter((field) => !placed.has(field.key) && (!allowedKeys || allowedKeys.includes(field.key))) : [];
  if (!options.length) return null;
  return (
    <Dropdown
      className="layout-add-field"
      aria-label="Add Field"
      value=""
      onChange={(event) => {
        if (event.target.value) onAdd(event.target.value);
      }}
    >
      <option value="">Add Field…</option>
      {options.map((field) => (
        <option key={field.key} value={field.key}>
          {field.label}
        </option>
      ))}
    </Dropdown>
  );
}

export function AddTextMenu({ onAdd }: { onAdd: (kind: (typeof contentBoxKinds)[number]) => void }) {
  return (
    <Dropdown
      className="layout-add-text"
      aria-label="Add Text"
      value=""
      onChange={(event) => {
        if (event.target.value) onAdd(event.target.value as (typeof contentBoxKinds)[number]);
      }}
    >
      <option value="">Add Text…</option>
      {contentBoxKinds.map((kind) => (
        <option key={kind} value={kind}>
          {variantNames[kind]}
        </option>
      ))}
    </Dropdown>
  );
}

// The box list of the card builder's Boxes display: add, edit text, remove.
export function BoxEditorList({
  source,
  container,
  onChange,
  textOnly = false,
}: {
  source: SourceKey;
  container: BoxGrid;
  onChange: (container: BoxGrid) => void;
  // The card builder picks field boxes in its Fields picker: here
  // only text boxes are listed and added.
  textOnly?: boolean;
}) {
  const deletion = useDeletion();
  const boxes = container.boxes;
  const set = (next: LayoutBox[]) => onChange({ ...container, boxes: next });
  const remove = (id: string) => set(boxes.filter((box) => box.id !== id));
  return (
    <div className="layout-box-editor">
      <ul>
        {boxes.filter((box) => !layoutItemGone(box) && !(textOnly && box.kind === "field")).map((box) => (
          <li key={box.id}>
            {box.kind === "field" ? (
              <>
                <span>{fieldDef(source, box.field!)?.label ?? box.field}</span>
                <button type="button" className="layout-box-remove" aria-label={`Hide ${fieldDef(source, box.field!)?.label ?? box.field}`} onClick={() => remove(box.id)}>
                  <X size={14} />
                </button>
              </>
            ) : (
              <>
                <input
                  aria-label={`${variantNames[box.kind]} Text`}
                  value={box.text ?? ""}
                  maxLength={2000}
                  onChange={(event) =>
                    set(boxes.map((b) => (b.id === box.id ? { ...b, text: event.target.value } : b)))
                  }
                />

              </>
            )}
            <DeleteLayoutButton name={box.kind === "field" ? (fieldDef(source, box.field!)?.label ?? box.field!) : variantNames[box.kind]}
              onDelete={() => set(boxes.map((b) => b.id === box.id ? { ...b, deleted: deletion(b.kind === "field" ? (fieldDef(source, b.field!)?.label ?? b.field!) : variantNames[b.kind]) } : b))} />
          </li>
        ))}
      </ul>
      <div className="layout-box-adds">
        {!textOnly && <AddFieldMenu source={source} boxes={boxes} onAdd={(field) => onChange(addFieldBox(container, field))} />}
        <AddTextMenu onAdd={(kind) => onChange(addTextBox(container, kind))} />
      </div>
    </div>
  );
}
