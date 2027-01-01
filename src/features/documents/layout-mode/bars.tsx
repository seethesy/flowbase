import type { ReactNode } from "react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowDown, ArrowUp, ArrowUpToLine, Baseline, Bold, Columns2, Heading, Highlighter, Image as ImageIcon, IndentDecrease, IndentIncrease, Italic,
  List, ListOrdered, Minus, PanelTop, Plus, Redo2, RemoveFormatting, RotateCcw, Scissors, Square, Strikethrough, Table as TableIcon, Trash2, Underline, Undo2, UnfoldVertical,
} from "lucide-react";
import { fieldKeys, fieldLabels, tokenOf, type FieldKey } from "../../../../shared/document-template";
import type { NamedColor } from "../../../../shared/rich-text";
import type { SectionFit, SectionPlace, SectionShare, TextAlign, TextLook } from "../../../../shared/section-layout";
import { T, useCopy } from "../../../app/copy";
import { Button } from "../../../components/ui/button";
import { Dropdown, type DropdownOption } from "../../../components/ui/Dropdown";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import type { LineState } from "./page-lines";
import type { ListKind, Mark, TableState } from "./text-editing";

// The rows of controls over the pages: the look of the chosen text, the place of the
// chosen section, and the table, picture or divider the cursor is in.

// A press leaves the cursor in the text.
const stay = (event: { preventDefault: () => void }) => event.preventDefault();
function Tool({ label, on, disabled, onPress, icon, children, danger = false }: { label: string; on?: boolean; disabled?: boolean; onPress: () => void; icon: ReactNode; children?: ReactNode; danger?: boolean }) {
  return (
    <Button type="button" size={children ? undefined : "icon"} variant={danger ? "destructive-ghost" : "ghost"} className={`doc-layout-tool${on ? " is-on" : ""}`} aria-label={label} title={children ? undefined : label}
      aria-pressed={on} disabled={disabled} onMouseDown={stay} onClick={onPress}>{icon}{children}</Button>
  );
}
const Rule = () => <span className="doc-layout-bar-rule" aria-hidden />;

const looks: { value: TextLook; label: string }[] = [{ value: "body", label: "Body" }, { value: "heading", label: "Heading" }, { value: "subheading", label: "Subheading" }, { value: "small", label: "Small Text" }];
const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 60, 72];
const aligns: { value: TextAlign; label: string; icon: ReactNode }[] = [
  { value: "left", label: "Align Left", icon: <AlignLeft size={15} aria-hidden /> }, { value: "center", label: "Align Center", icon: <AlignCenter size={15} aria-hidden /> },
  { value: "right", label: "Align Right", icon: <AlignRight size={15} aria-hidden /> }, { value: "justify", label: "Justify", icon: <AlignJustify size={15} aria-hidden /> },
];

export type FormatActions = {
  look: (look: TextLook) => void;
  size: (size: number) => void;
  mark: (mark: Mark) => void;
  // null: the color the text had.
  color: (hex: string | null) => void;
  highlight: (hex: string | null) => void;
  align: (align: TextAlign) => void;
  list: (kind: ListKind) => void;
  indent: (by: 1 | -1) => void;
  clear: () => void;
  table: () => void;
  divider: () => void;
  image: () => void;
  field: ((token: string) => void) | null;
};

const Swatch = ({ color }: { color: string | null | undefined }) => (color ? <span className="doc-layout-swatch" style={{ background: color }} aria-hidden /> : null);
const colorOptions = (colors: readonly NamedColor[], none: string): DropdownOption[] => [
  { value: "", label: none },
  ...colors.map(({ name, hex }) => ({ value: hex, text: name, label: <span className="doc-layout-color"><Swatch color={hex} />{name}</span> })),
];

export function FormatBar({ state, can, sized, inserts, colors, highlights, history, actions }: {
  // How the chosen text looks; null: none is chosen.
  state: LineState | null;
  can: boolean;
  // Its style and size can be set (a proposal's header has its own).
  sized: boolean;
  // What can be put in where the cursor is.
  inserts: { table: boolean; divider: boolean; image: boolean; field: boolean };
  colors: readonly NamedColor[];
  highlights: readonly NamedColor[];
  history: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
  actions: FormatActions;
}) {
  const off = !can || !state;
  const sizeText = useCopy("layout-mode.format.size", "Size");
  const size = state?.size ? Math.round(state.size * 2) / 2 : null;
  const known = size === null || sizes.includes(size) ? sizes : [...sizes, size].sort((a, b) => a - b);
  const marks: [Mark, string, ReactNode][] = [
    ["bold", "Bold", <Bold key="b" size={15} aria-hidden />], ["italic", "Italic", <Italic key="i" size={15} aria-hidden />],
    ["underline", "Underline", <Underline key="u" size={15} aria-hidden />], ["strike", "Strikethrough", <Strikethrough key="s" size={15} aria-hidden />],
  ];
  return (
    <div className="doc-layout-bar" role="toolbar" aria-label="Text Formatting">
      <Tool label="Undo" icon={<Undo2 size={15} aria-hidden />} disabled={!history.canUndo} onPress={history.undo} />
      <Tool label="Redo" icon={<Redo2 size={15} aria-hidden />} disabled={!history.canRedo} onPress={history.redo} />
      <Rule />
      <Dropdown aria-label="Style" className="doc-layout-style" value={state?.look ?? "body"} disabled={off || !sized} onChange={(event) => actions.look(event.target.value as TextLook)} options={looks} />
      <Dropdown aria-label="Size" className="doc-layout-size" value={size === null ? "" : String(size)} placeholder={sizeText} disabled={off || !sized} onChange={(event) => { if (event.target.value) actions.size(Number(event.target.value)); }}
        options={known.map((one) => ({ value: String(one), label: String(one) }))} />
      <Rule />
      {marks.map(([mark, label, icon]) => <Tool key={mark} label={label} icon={icon} on={state?.[mark] ?? false} disabled={off} onPress={() => actions.mark(mark)} />)}
      <Dropdown variant="button" aria-label="Text Color" className="doc-layout-color-menu" title="Text Color" value={colors.some(({ hex }) => hex === state?.color) ? state!.color! : ""} disabled={off} options={colorOptions(colors, "Automatic")}
        summary={<><Baseline size={15} aria-hidden /><Swatch color={state?.color} /></>} onChange={(event) => actions.color(event.target.value || null)} />
      <Dropdown variant="button" aria-label="Highlight" className="doc-layout-color-menu" title="Highlight" value={highlights.some(({ hex }) => hex === state?.highlight) ? state!.highlight! : ""} disabled={off} options={colorOptions(highlights, "No Highlight")}
        summary={<><Highlighter size={15} aria-hidden /><Swatch color={state?.highlight} /></>} onChange={(event) => actions.highlight(event.target.value || null)} />
      <Rule />
      {aligns.map(({ value, label, icon }) => <Tool key={value} label={label} icon={icon} on={state?.align === value && !off} disabled={off} onPress={() => actions.align(value)} />)}
      <Rule />
      <Tool label="Bulleted List" icon={<List size={15} aria-hidden />} on={state?.list === "bullet"} disabled={off} onPress={() => actions.list("bullet")} />
      <Tool label="Numbered List" icon={<ListOrdered size={15} aria-hidden />} on={state?.list === "number"} disabled={off} onPress={() => actions.list("number")} />
      <Tool label="Less Indent" icon={<IndentDecrease size={15} aria-hidden />} disabled={off} onPress={() => actions.indent(-1)} />
      <Tool label="More Indent" icon={<IndentIncrease size={15} aria-hidden />} disabled={off} onPress={() => actions.indent(1)} />
      <Rule />
      <Tool label="Insert Table" icon={<TableIcon size={15} aria-hidden />} disabled={!inserts.table} onPress={actions.table} />
      <Tool label="Insert Divider" icon={<Minus size={15} aria-hidden />} disabled={!inserts.divider} onPress={actions.divider} />
      <Tool label="Insert Image" icon={<ImageIcon size={15} aria-hidden />} disabled={!inserts.image} onPress={actions.image} />
      <Tool label="Clear Formatting" icon={<RemoveFormatting size={15} aria-hidden />} disabled={off} onPress={actions.clear} />
      {actions.field && (
        <Dropdown aria-label="Insert Field" value="" disabled={!inserts.field} onChange={(event) => { if (event.target.value) actions.field!(tokenOf(event.target.value as FieldKey)); }}>
          <option value="">Insert Field…</option>
          {fieldKeys.map((key) => <option key={key} value={key}>{fieldLabels[key]}</option>)}
        </Dropdown>
      )}
    </div>
  );
}

export type SectionActions = {
  place: (change: Partial<SectionPlace>) => void;
  share: (share: SectionShare) => void;
  newPage: (on: boolean) => void;
  breakHere: () => void;
  move: (by: -1 | 1) => void;
};

export function SectionBar({ name, place, share, can, canMove, canBreak, startsPage, actions }: {
  // The section's name, or on a phone the list to choose it from.
  name: ReactNode;
  // null: no section is chosen.
  place: SectionPlace | null;
  // Which of two side by side is the wider one; null: it stands alone.
  share: SectionShare | null;
  can: boolean;
  canMove: { up: boolean; down: boolean };
  canBreak: boolean;
  startsPage: boolean;
  actions: SectionActions;
}) {
  const off = !can || !place;
  return (
    <div className="doc-layout-bar" role="toolbar" aria-label="Section Layout">
      {name}
      <Rule />
      <SegmentedControl label="Section Width" quiet disabled={off} value={place?.width ?? "full"} onChange={(width) => actions.place({ width })}
        options={[{ value: "full", label: "Full", icon: <Square size={13} /> }, { value: "half", label: "Half", icon: <Columns2 size={13} /> }]} />
      <SegmentedControl label="Wider Side" quiet disabled={off || !share} value={share ?? "even"} onChange={actions.share}
        options={[{ value: "even", label: "Even" }, { value: "left", label: "Left" }, { value: "right", label: "Right" }]} />
      <SegmentedControl label="Columns" quiet disabled={off} value={String(place?.columns ?? 1) as "1" | "2"} onChange={(columns) => actions.place({ columns: columns === "2" ? 2 : 1 })}
        options={[{ value: "1", label: "1 Column" }, { value: "2", label: "2 Columns" }]} />
      <Dropdown aria-label="Space Around" className="doc-layout-fit" value={place?.fit ?? "fit"} disabled={off} onChange={(event) => actions.place({ fit: event.target.value as SectionFit })}
        options={[{ value: "tight", label: "Tight" }, { value: "fit", label: "Fit" }, { value: "roomy", label: "Roomy" }]} />
      <Rule />
      <Tool label="New Page" icon={<ArrowUpToLine size={15} aria-hidden />} on={startsPage} disabled={off} onPress={() => actions.newPage(!startsPage)}><T id="layout-mode.section.new-page">New Page</T></Tool>
      <Tool label="Can Split" icon={<UnfoldVertical size={15} aria-hidden />} on={place?.split ?? false} disabled={off} onPress={() => actions.place({ split: !place?.split })}><T id="layout-mode.section.can-split">Can Split</T></Tool>
      <Tool label="Break Here" icon={<Scissors size={15} aria-hidden />} disabled={!canBreak} onPress={actions.breakHere}><T id="layout-mode.section.break-here">Break Here</T></Tool>
      <Rule />
      <Tool label="Show Heading" icon={<Heading size={15} aria-hidden />} on={Boolean(place && !place.hideHeading)} disabled={off} onPress={() => actions.place({ hideHeading: !place?.hideHeading })} />
      <Tool label="Move Section Up" icon={<ArrowUp size={15} aria-hidden />} disabled={!canMove.up} onPress={() => actions.move(-1)} />
      <Tool label="Move Section Down" icon={<ArrowDown size={15} aria-hidden />} disabled={!canMove.down} onPress={() => actions.move(1)} />
    </div>
  );
}

export const ResetLayout = ({ disabled, onReset }: { disabled: boolean; onReset: () => void }) =>
  <span className="doc-layout-reset"><Tool label="Reset Layout" icon={<RotateCcw size={15} aria-hidden />} disabled={disabled} onPress={onReset}><T id="layout-mode.section.reset">Reset Layout</T></Tool></span>;

export const RemoveSection = ({ onRemove }: { onRemove: () => void }) =>
  <Tool label="Remove Section" icon={<Trash2 size={15} aria-hidden />} danger onPress={onRemove}><T id="layout-mode.section.remove">Remove Section</T></Tool>;

export type TableActions = { addRow: () => void; addColumn: () => void; removeRow: () => void; removeColumn: () => void; header: () => void; remove: () => void };
export function TableBar({ table, disabled, actions }: { table: TableState; disabled: boolean; actions: TableActions }) {
  return (
    <div className="doc-layout-tools" role="toolbar" aria-label="Table">
      <strong className="doc-layout-bar-name"><T id="layout-mode.table.name">Table</T></strong>
      <Rule />
      <Tool label="Add Row" icon={<Plus size={15} aria-hidden />} disabled={disabled} onPress={actions.addRow}><T id="layout-mode.table.row">Row</T></Tool>
      <Tool label="Add Column" icon={<Plus size={15} aria-hidden />} disabled={disabled || table.columns >= 20} onPress={actions.addColumn}><T id="layout-mode.table.column">Column</T></Tool>
      <Tool label="Remove Row" icon={<Minus size={15} aria-hidden />} disabled={disabled} onPress={actions.removeRow}><T id="layout-mode.table.row">Row</T></Tool>
      <Tool label="Remove Column" icon={<Minus size={15} aria-hidden />} disabled={disabled} onPress={actions.removeColumn}><T id="layout-mode.table.column">Column</T></Tool>
      <Tool label="Header Row" icon={<PanelTop size={15} aria-hidden />} on={table.header} disabled={disabled} onPress={actions.header}><T id="layout-mode.table.header">Header Row</T></Tool>
      <Tool label="Delete Table" icon={<Trash2 size={15} aria-hidden />} danger disabled={disabled} onPress={actions.remove}><T id="layout-mode.table.delete">Delete Table</T></Tool>
    </div>
  );
}

export type ImageSize = "small" | "medium" | "full";
export function ObjectBar({ object, disabled, onSize, onRemove }: { object: { kind: "image"; size: ImageSize } | { kind: "divider" }; disabled: boolean; onSize: (size: ImageSize) => void; onRemove: () => void }) {
  const isImage = object.kind === "image";
  return (
    <div className="doc-layout-tools" role="toolbar" aria-label={isImage ? "Image" : "Divider"}>
      <strong className="doc-layout-bar-name">{isImage ? <T id="layout-mode.image.name">Image</T> : <T id="layout-mode.divider.name">Divider</T>}</strong>
      <Rule />
      {isImage && (
        <SegmentedControl label="Image Size" quiet disabled={disabled} value={object.size} onChange={onSize}
          options={[{ value: "small", label: "Small" }, { value: "medium", label: "Medium" }, { value: "full", label: "Full Width" }]} />
      )}
      <Tool label={isImage ? "Remove Image" : "Remove Divider"} icon={<Trash2 size={15} aria-hidden />} danger disabled={disabled} onPress={onRemove}>
        {isImage ? <T id="layout-mode.image.remove">Remove Image</T> : <T id="layout-mode.divider.remove">Remove Divider</T>}
      </Tool>
    </div>
  );
}
