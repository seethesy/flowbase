import { lazy, Suspense, useEffect, type ReactNode } from "react";
import type { SourceKey } from "../../../shared/fields";
import { type BoxGrid } from "../../../shared/layout";
import { LoadingIndicator, Section } from "../../components/shared";
import { usePageLayoutContext } from "./layout-state";
import { useFieldCardRegistry } from "./field-card-registry";
const CardGridEditor = lazy(() => import("./card-grid-editor"));

// A field card in live edit: the card's own grid, edited
// like the page grid. Every box can be hidden or deleted, required fields too.
// As a Fields organizer, its fields are listed and added
// (into the first empty cell) in its block's Content tab (field-card-content.tsx),
// not with canvas menus, and one press on a box selects that box. Edit chrome
// wording isn't wrapped in <T>.
export default function FieldCardEditor({
  cardKey,
  source,
  row,
  title,
  container,
  fields,
}: {
  cardKey: string;
  source: SourceKey;
  row: Record<string, unknown>;
  title: ReactNode;
  container: BoxGrid;
  // The page's own fields, in order, for the default boxes.
  fields: string[];
}) {
  const layout = usePageLayoutContext()!;
  const set = (next: BoxGrid) => layout.update((doc) => ({ ...doc, fieldBoxes: { ...doc.fieldBoxes, [cardKey]: next } }));
  const register = useFieldCardRegistry();
  const fieldList = fields.join(",");
  useEffect(() => {
    register?.(cardKey, { source, fields: fieldList ? fieldList.split(",") : [] });
    return () => register?.(cardKey, null);
  }, [register, cardKey, source, fieldList]);
  return (
    <Section title={title}>
      <div className="layout-field-card editing" data-field-card={cardKey}>
        <Suspense fallback={<LoadingIndicator compact />}>
          <CardGridEditor
            label={`Fields of ${cardKey}`}
            source={source}
            container={container}
            onChange={set}
            row={row}
            adds={false}
            directSelect
          />
        </Suspense>
      </div>
    </Section>
  );
}
