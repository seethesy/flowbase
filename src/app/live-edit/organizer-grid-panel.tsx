import { lazy, Suspense } from "react";
import { fieldDef, type SourceKey } from "../../../shared/fields";
import { type BoxGap, type BoxGrid, type CardConfig } from "../../../shared/layout";
import { boxGridOf, type GridResult } from "../../../shared/page-grid";
import { boxGridDoc, fromBoxGridDoc, type BoxGridDoc } from "../../../shared/page-grid-edit";
import { organizerShape, setOrganizerColumns, setOrganizerRows } from "../../../shared/organizer-grid";
import { Stepper } from "./inspector-controls";
const GridTab = lazy(() => import("./grid-map").then((module) => ({ default: module.GridTab })));
import { variantNames } from "./text-variants";
import { useEditor } from "./editor-context";
import { cardSourceKey } from "../../../shared/card-source";
import { EditingExample, useCardRows } from "../../components/custom-card";

const CardGridEditor = lazy(() => import("./card-grid-editor"));

// An organizer (a Card, Note or Fields organizer, or a
// built-in card showing boxes) edits its own grid in its inspector's Grid tab
// ("Inside this card"): Rows and Columns (steppers), then the same
// actions and layout map as the page's Grid tab (GridTab), with the gap
// between boxes. Adding a row or column never removes a box; taking one away that
// holds a box is refused and names it. While the organizer or one of its
// boxes is selected the canvas draws its inner grid with the page grid's
// guides (OrganizerCanvas). Edit chrome: its wording isn't wrapped in <T>.


// The organizer's boxes, its source and how to save them back.
export function organizerOf(card: CardConfig | null, recordSource: SourceKey | null) {
  if (!card || card.display.type !== "boxes") return null;
  return { container: boxGridOf(card.display), source: cardSourceKey(card, recordSource) };
}

export const boxNames = (container: BoxGrid, source: SourceKey | null) => (id: string) => {
  const box = container.boxes.find((each) => each.id === id);
  if (!box) return id;
  return box.kind === "field" ? ((source && fieldDef(source, box.field!)?.label) ?? box.field!) : variantNames[box.kind];
};

export function OrganizerGridTab({ gridKey, container, source, onChange }: { gridKey: string; container: BoxGrid; source: SourceKey | null; onChange: (next: BoxGrid) => void }) {
  const editor = useEditor();
  const grid = editor?.grids.find((each) => each.key === gridKey);
  const doc = boxGridDoc(container);
  const names = boxNames(container, source);
  const shape = organizerShape(container.grid);
  const run = (result: GridResult<BoxGridDoc>) => {
    if (!result.ok) return editor?.announce(result.reason, true);
    onChange(fromBoxGridDoc(result.doc));
    editor?.announce(result.outcome.message, false);
  };
  const setGap = (gap: BoxGap) => {
    const next = { ...container };
    if (gap === "fit") delete next.gap;
    else next.gap = gap;
    onChange(next);
  };
  return (
    <section className="layout-organizer-grid" aria-label="Inside This Organizer">
      <div className="layout-inspector-number">
        <span>Rows</span>
        <Stepper label="Rows" min={1} max={40} value={shape.rows} onChange={(rows) => run(setOrganizerRows(doc, rows, names))} />
      </div>
      <div className="layout-inspector-number">
        <span>Columns</span>
        <Stepper label="Columns" min={1} max={12} value={shape.cols ?? shape.widths.length} onChange={(cols) => run(setOrganizerColumns(doc, cols, names))} />
      </div>
      {shape.cols === null && <p className="muted layout-inspector-hint">Its rows have different columns; Columns sets every row.</p>}
      {grid ? (
        <Suspense fallback={null}>
          <GridTab grid={grid} heading="Inside This Card" gap={{ value: container.gap ?? "fit", onChange: setGap }} />
        </Suspense>
      ) : (
        <p className="muted">Select the organizer on the page to see its grid.</p>
      )}
    </section>
  );
}

// The organizer's inner grid on the canvas while it (or one of its boxes) is
// selected: the card grid editor's guides, rows and cells, without its own
// add menus (the Content tab's "+ Add" and each empty cell's "+" add).
export const organizerGridLabel = (name: string) => `Inside ${name}`;
export function OrganizerCanvas({ name, title, container, source, onChange, card, cardId, pageKey, record }: {
  name: string; title: string; container: BoxGrid; source: SourceKey; onChange: (next: BoxGrid) => void;
  // The organizer's card, so its boxes show real values (the record
  // it shows, or an example one) instead of "—".
  card: CardConfig; cardId: string; pageKey: string; record: { source: SourceKey; id: string } | null;
}) {
  const { rows, editingName } = useCardRows(card, cardId, pageKey, record, true);
  return (
    <div className="layout-organizer-canvas">
      <Suspense fallback={null}>
        <CardGridEditor label={organizerGridLabel(name)} title={title || undefined} source={source} container={container} onChange={onChange} addFields={false} adds={false}
          row={rows.data?.[0] ?? null} note={editingName ? <EditingExample name={editingName} /> : undefined} />
      </Suspense>
    </div>
  );
}
