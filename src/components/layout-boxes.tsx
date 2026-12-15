import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { canReadField, type SourceKey } from "../../shared/fields";
import { boxGapOf, layoutItemGone, type BoxGap, type LayoutBox } from "../../shared/layout";
import { boxGridOf, viewGrid, type PageGridSpec, type PageGridSpecV4 } from "../../shared/page-grid";
import { usePermissions } from "../app/permissions";
import { fillStyle, GridLayout } from "../app/live-edit/grid-layout";
import { styleClass, styleVars } from "../app/live-edit/layout-style-view";
import { FieldLabel, FieldValue } from "./layout-fields";
import { EventDocsRow } from "../features/events/event-docs";
import { usePageLayoutContext } from "../app/live-edit/layout-context";
import { LazyPageNote } from "../features/notes/lazy-page-note";
import { layoutNotes } from "../../shared/notes";
import { conditionsMet } from "../../shared/show-when";
import { ContentButton, ContentList, contentTextKind } from "./content-view";

// Field boxes (label + value) and free-text boxes on a card's own grid
// (version 5), as everyone sees them: each
// row with its own columns as shares of the card's width, each its height in
// px at least and growing to fit its boxes, so a value is
// never cut off; a long value wraps. Every box fills its cell, so
// there are no gaps under short values. Phones keep the card's
// columns. A viewer who can't read a field doesn't get its box;
// a column or row holding only such boxes collapses, like a page grid's.

// Gaps between a card grid's columns and rows, px (matches .layout-boxes).
export const BOX_COL_GAP = 12;
export const BOX_ROW_GAP = 8;

export function boxPosition(box: { x: number; w: number }): CSSProperties {
  return { gridColumn: `${box.x + 1} / span ${box.w}` };
}

// A field box's value in record Edit mode: set by the record page
// around its cards, it turns each shown, editable field into its input, in the
// box where the field shows. Null outside Edit mode.
export type FieldEditor = (field: string) => ReactNode | null;
export const FieldEditorContext = createContext<{ source: SourceKey; editor: FieldEditor } | null>(null);

export function BoxContent({ box, source, row }: { box: LayoutBox; source: SourceKey; row: Record<string, unknown> | null }) {
  const editing = useContext(FieldEditorContext);
  const page = usePageLayoutContext();
  // A Heading or Text left empty shows nothing on the page.
  if (box.kind === "heading") return box.text ? <h3 className="layout-box-heading">{box.text}</h3> : null;
  // A note box is a notes doc. Live edit draws the same
  // doc (inert there), so a Note is as tall in the editor as on the page; a
  // Note not saved yet has no doc and shows its text.
  if (box.kind === "note")
    return page?.saved && (!page.editing || layoutNotes(page.saved).some((note) => note.itemId === box.id && !note.gone))
      // A Note organizer's header names it; its doc's title shows only when set.
      ? <LazyPageNote pageKey={page.pageKey} itemId={box.id} fallback={box.text ?? ""} className="layout-box-note" docTitle={Boolean(box.noteTitle?.trim())} />
      : box.text ? <p className="layout-box-note">{box.text}</p> : null;
  if (box.kind === "text") return box.text ? <p className="layout-box-text">{box.text}</p> : null;
  // Content added into an organizer.
  if (box.kind === "button") return <ContentButton text={box.text ?? ""} link={box.link} />;
  if (box.kind === "list") return <ContentList text={box.text ?? ""} listStyle={box.listStyle} />;
  if (box.kind === "divider") return <hr className="layout-text-divider" />;
  if (source === "events" && box.field === "documents") return <EventDocsRow eventId={String(row?.id ?? "")} />;
  const input = editing && editing.source === source ? editing.editor(box.field!) : null;
  if (input)
    return (
      <div className="layout-box-input">
        <small className={box.labelHidden ? "sr-only" : undefined}>
          <FieldLabel source={source} field={box.field!} />
        </small>
        {input}
      </div>
    );
  // A box's label can be hidden (its value still names it for screen readers).
  return (
    <>
      <small className={box.labelHidden ? "sr-only" : undefined}>
        <FieldLabel source={source} field={box.field!} />
      </small>
      <strong>{row ? <FieldValue source={source} field={box.field!} row={row} /> : "—"}</strong>
    </>
  );
}

export function useVisibleBoxes(boxes: LayoutBox[], source: SourceKey) {
  const { actor } = usePermissions();
  return boxes.filter((box) => !layoutItemGone(box) && (box.kind !== "field" || (actor !== null && canReadField(actor, source, box.field!))));
}

export function BoxesView({
  boxes: container,
  source,
  row,
  renderField,
}: {
  // A card's boxes with their grid; older cards' boxes convert.
  boxes: { grid?: PageGridSpec | PageGridSpecV4; boxes: LayoutBox[]; gap?: BoxGap };
  source: SourceKey;
  row: Record<string, unknown> | null;
  renderField?: (field: string) => ReactNode;
}) {
  const { grid, boxes: all, gap } = boxGridOf(container);
  // A box whose conditions the page's record doesn't meet is left
  // out and its cell stays empty.
  const record = usePageLayoutContext()?.record ?? null;
  const { actor } = usePermissions();
  const boxes = all.filter((box) => !box.showWhen?.length || !record || conditionsMet(record.source, record.row ?? null, box.showWhen, { actor }));
  const visible = useVisibleBoxes(boxes, source);
  const view = viewGrid(grid, boxes.filter((box) => !layoutItemGone(box)), visible);
  return (
    <GridLayout
      grid={view.grid}
      items={view.items}
      colGap={boxGapOf(gap).col}
      rowGap={boxGapOf(gap).row}
      className="layout-boxes"
      renderItem={(box, place) => (
        <div
          key={box.id}
          className={`layout-box layout-box--${box.kind} ${styleClass(box.style, contentTextKind(box.kind))}`}
          style={{ ...place.style, ...fillStyle(box, view.grid, place.slot, false), ...styleVars(box.style, contentTextKind(box.kind)) }}
          data-box-id={box.id}
        >
          {box.kind === "field" && renderField ? renderField(box.field!) : <BoxContent box={box} source={source} row={row} />}
        </div>
      )}
    />
  );
}
