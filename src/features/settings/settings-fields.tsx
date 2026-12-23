import { Children, Fragment, isValidElement, lazy, Suspense, type ReactNode } from "react";
import { layoutItemGone, type BoxGrid } from "../../../shared/layout";
import { defaultBoxGrid, boxGridOf } from "../../../shared/page-grid";
import { BoxesView } from "../../components/layout-boxes";
import { LoadingSkeleton } from "../../components/shared";
import { usePageLayoutContext } from "../../app/live-edit/layout-state";
import { T } from "../../app/copy";

const CardGridEditor = lazy(() => import("../../app/live-edit/card-grid-editor"));

// `always`: the form can't do without this field, so a saved grid that has no
// box for it shows it under the grid.
export type SettingsField = { id: string; content: ReactNode; always?: boolean };

export function SettingsFieldBox({ children }: { id: string; children: ReactNode }) {
  return <>{children}</>;
}

function fieldsIn(node: ReactNode): SettingsField[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ id?: string; children?: ReactNode }>(child)) return [];
    if (child.type === SettingsFieldBox && child.props.id)
      return [{ id: child.props.id, content: child.props.children }];
    return fieldsIn(child.props.children);
  });
}

// The code's form is kept intact until an Admin saves a grid. The saved grid
// places the same controlled inputs, so moving or hiding one cannot clear data.
export function SettingsFields({ cardKey, fields, children }: {
  cardKey: string;
  fields?: SettingsField[];
  children: ReactNode;
}) {
  const layout = usePageLayoutContext();
  const stored = layout?.doc?.fieldBoxes[cardKey];
  const saved = stored ? boxGridOf(stored) : null;
  if (!layout?.editing && !saved) return <>{children}</>;
  const items = fields ?? fieldsIn(children);
  const byId = new Map(items.map((field) => [field.id, field.content]));
  const renderField = (field: string) => byId.get(field) ?? null;
  const container = saved ?? defaultBoxGrid(items.map((field) => field.id));
  const placed = new Set(container.boxes.filter((box) => !layoutItemGone(box)).map((box) => box.field));
  const unplaced = items.filter((field) => field.always && !placed.has(field.id))
    .map((field) => <Fragment key={field.id}>{field.content}</Fragment>);
  if (!layout?.editing) return <div className="layout-field-card" data-field-card={cardKey}>
    <BoxesView boxes={container} source="settings-fields" row={null} renderField={renderField} />
    {unplaced}
  </div>;
  const set = (next: BoxGrid) => layout.update((doc) => ({ ...doc, fieldBoxes: { ...doc.fieldBoxes, [cardKey]: next } }));
  return <div className="layout-field-card editing" data-field-card={cardKey}>
    <Suspense fallback={<LoadingSkeleton compact />}>
      <CardGridEditor label={`Fields of ${cardKey}`} source="settings-fields" container={container}
        onChange={set} renderField={renderField} allowedFields={items.map((field) => field.id)}
        actions={<button type="button" className="btn btn-ghost" disabled={!saved || container.boxes.some(layoutItemGone)}
          onClick={() => layout.update((doc) => {
            const fieldBoxes = { ...doc.fieldBoxes };
            delete fieldBoxes[cardKey];
            return { ...doc, fieldBoxes };
          })}><T id="settings.fields-grid.reset">Reset fields</T></button>} />
    </Suspense>
    {unplaced}
  </div>;
}
