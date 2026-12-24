import { readableFields } from "../../../shared/fields";
import { fieldAvailable } from "../../../shared/field-availability";
import { layoutItemGone, listOnlyFields, type BoxGrid } from "../../../shared/layout";
import { boxGridOf } from "../../../shared/page-grid";
import { Button } from "../../components/ui/button";
import { usePermissions } from "../permissions";
import { addFieldBox, addTextBox } from "./box-editor";
import { AddMenu, FieldPicker, pickFieldBoxes } from "./card-builder";
import { defaultFieldBoxes } from "./field-card";
import type { FieldCardInfo } from "./field-card-registry";
import { usePageLayoutContext } from "./layout-state";

// A record page's field card (Client facts) in its block's Content
// tab, as a Fields organizer's: its Fields list (each with Show label), "+ Add
// a field" and "+ Add text", which go into the card's first empty cell at once
// (else a new row at its bottom), and Reset fields. The boxes keep their
// places on the card's grid; a field taken off the list leaves its cell empty.
// Edit chrome: its wording isn't wrapped in <T>.
export default function FieldCardContent({ cardKey, info }: { cardKey: string; info: FieldCardInfo }) {
  const layout = usePageLayoutContext()!;
  const { actor } = usePermissions();
  const stored = layout.doc?.fieldBoxes[cardKey];
  const saved = stored ? boxGridOf(stored) : undefined;
  const container = saved ?? defaultFieldBoxes(info.fields);
  const set = (next: BoxGrid) => layout.update((doc) => ({ ...doc, fieldBoxes: { ...doc.fieldBoxes, [cardKey]: next } }));
  const reset = () =>
    layout.update((doc) => {
      // Reset fields must not resurrect tombstoned boxes. Only a page reset does.
      if (container.boxes.some(layoutItemGone)) return doc;
      const fieldBoxes = { ...doc.fieldBoxes };
      delete fieldBoxes[cardKey];
      return { ...doc, fieldBoxes };
    });
  // The fields this viewer may read and the record type uses on its own page.
  const fields = actor ? readableFields(actor, info.source).filter((field) =>
    fieldAvailable(info.source, field.key) && !listOnlyFields[info.source]?.includes(field.key)) : [];
  const shownBox = (key: string) => container.boxes.find((box) => box.kind === "field" && box.field === key && !layoutItemGone(box));
  const picked = container.boxes.filter((box) => box.kind === "field" && !layoutItemGone(box)).map((box) => box.field!);
  const addable = fields.filter((field) => !picked.includes(field.key));
  const labels = {
    shown: (key: string) => !shownBox(key)?.labelHidden,
    set: (key: string, shown: boolean) =>
      set({ ...container, boxes: container.boxes.map((box) => (box.kind === "field" && box.field === key ? { ...box, labelHidden: shown ? undefined : true } : box)) }),
  };
  return (
    <fieldset className="layout-card-fields" data-field-card-content={cardKey}>
      <legend>Fields</legend>
      <FieldPicker fields={fields} picked={picked} noun="fields" more={false} labels={labels} onChange={(keys) => set(pickFieldBoxes(container, keys))} />
      <div className="layout-field-card-adds">
        <AddMenu label="+ Add a Field" menuLabel="Fields to Add" fields={addable} texts={false} onField={(key) => set(addFieldBox(container, key))} onText={() => undefined} />
        <AddMenu label="+ Add Text" menuLabel="Text to Add" fields={[]} texts onField={() => undefined} onText={(variant) => set(addTextBox(container, variant))} />
        <Button variant="ghost" disabled={!saved || container.boxes.some(layoutItemGone)} onClick={reset}>
          Reset Fields
        </Button>
      </div>
    </fieldset>
  );
}
