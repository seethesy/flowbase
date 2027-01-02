import type { ReactNode } from "react";
import { clsx } from "clsx";
import { Eye, EyeOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import { isAdded, kitchenBeo, type KitchenBeoCourse, type KitchenBeoDrink, type KitchenBeoLine, type KitchenBeoTag } from "../../../shared/kitchen-beo";
import { kitchenUnits, type KitchenBeoChanges, type KitchenTagChange, type KitchenUnit } from "../../../shared/kitchen-beo-changes";
import {
  addDish, addDrink, courseRow, isOwnTag, removeDish, removeDrink, resetCourse, resetDrink, resetLine, setCourse, setDrink, setLine, setNotes, setOrder, setTag,
} from "../../../shared/kitchen-beo-edits";
import { isDrinkRecipe } from "../../../shared/drinks";
import { kitchenDisplayLabels, kitchenDisplays, type KitchenDisplay } from "../../../shared/kitchen-menu";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { listOptions } from "../../../shared/settings";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AutoGrowTextarea, Button, confirmDialog, Section } from "../../components/shared";
import { RecordEditActions } from "../../components/shared/record-edit";
import { ReorderList, type ReorderRow } from "../../components/shared/reorder-list";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { recipesApi } from "../../services/core";
import { useBusinessSettings } from "../../services/settings";
import { GuestTag } from "../common/guest-restrictions";
import { DrinksTitle, EventValues, Mark, NotesTitle, RemovedAllergens } from "./kitchen-beo-parts";
import { recipePickOption } from "./recipe-kind";
import type { KitchenBeoEdit } from "./use-kitchen-beo-edit";
import "./kitchen-beo-edit.css";

// The Kitchen BEO as a form, in the page's own layout: each course with its dishes,
// Food Ready By, the drinks and the notes. Every box changes only what the kitchen
// keeps over the event (shared/kitchen-beo-edits.ts).

type FormProps = { data: KitchenEventMenu; changes: KitchenBeoChanges; onChange: KitchenBeoEdit["change"] };

// The header's Edit; while editing, Reset All, Cancel and Save.
export function KitchenBeoEditActions({ edit }: { edit: KitchenBeoEdit }) {
  return (
    <>
      {edit.draft && (
        <Button variant="outline" disabled={edit.saving || !edit.changed} onClick={() => void edit.resetAll()}>
          <RotateCcw size={14} aria-hidden />
          <T id="kitchen-event-menu.reset-all">Reset All</T>
        </Button>
      )}
      <RecordEditActions editing={Boolean(edit.draft)} dirty={edit.dirty} saving={edit.saving}
        onEdit={edit.start} onSave={() => void edit.save()} onCancel={() => void edit.cancel()} />
    </>
  );
}

const units = kitchenUnits.map((unit) => ({ value: unit, label: unit }));
const styles = [{ value: "", label: "No Service Style" }, ...kitchenDisplays.map((display) => ({ value: display, label: kitchenDisplayLabels[display] }))];

function Reset({ name, onReset }: { name: string; onReset: () => void }) {
  return (
    <Button variant="outline" aria-label={`Reset ${name}`} onClick={onReset}>
      <RotateCcw size={14} aria-hidden />
      <T id="kitchen-event-menu.reset">Reset</T>
    </Button>
  );
}

function HideOrRemove({ name, added, hidden, onHide, onRemove }: { name: string; added: boolean; hidden: boolean; onHide: (hidden: boolean) => void; onRemove: () => void }) {
  if (added) return <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={onRemove}><Trash2 size={16} aria-hidden /></Button>;
  const label = hidden ? `Show ${name}` : `Hide ${name}`;
  return <Button variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={hidden} onClick={() => onHide(!hidden)}>{hidden ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}</Button>;
}

const HiddenMark = () => <span className="kitchen-mark" data-kitchen-mark="hidden"><T id="kitchen-event-menu.mark.hidden">Hidden</T></span>;

// A dish's tags, each with ×, and Plus: the company's allergens and dietary tags it
// doesn't have. Taking off an allergen of the recipe's asks first.
function TagsField({ line, name, recipes, onTag }: { line: KitchenBeoLine; name: string; recipes: (tag: KitchenTagChange) => boolean; onTag: (tag: KitchenTagChange, on: boolean) => void }) {
  const { lists } = useBusinessSettings();
  const has = (tone: KitchenBeoTag["tone"], label: string) => line.tags.some((tag) => tag.tone === tone && tag.label === label);
  const options = ([["allergy", "allergen", "Allergens"], ["dietary", "dietary_tag", "Dietary"]] as const).flatMap(([tone, list, group]) =>
    listOptions(lists[list]).filter(({ label }) => !has(tone, label)).map(({ label }) => ({ value: `${tone}:${label}`, label, text: label, group })));
  const remove = async ({ tone, label }: KitchenTagChange) => {
    if (tone === "allergy" && recipes({ tone, label }) && !(await confirmDialog({
      title: <T id="kitchen-event-menu.remove-allergen.title" values={{ allergen: label, dish: name }}>{"Take the {allergen} tag off {dish}?"}</T>,
      body: <T id="kitchen-event-menu.remove-allergen.body">The recipe says the dish contains it. The Kitchen BEO and its printout will say who removed the tag.</T>,
      confirmLabel: <T id="kitchen-event-menu.remove-allergen.confirm">Remove Tag</T>,
      tone: "danger",
    }))) return;
    onTag({ tone, label }, false);
  };
  return (
    <div className="kitchen-edit-tags" role="group" aria-label={`Tags of ${name}`}>
      {line.tags.map(({ tone, label, warning }) => (
        <GuestTag key={`${tone}:${label}`} tone={tone} label={label} mark={tone === "dietary" ? undefined : warning ? "warning" : "plain"} onRemove={() => void remove({ tone, label })} />
      ))}
      <Dropdown variant="add" searchable aria-label={`Add a Tag to ${name}`} value="" disabled={!options.length} options={options} summary={<Plus size={14} aria-hidden />}
        onValueChange={(value) => {
          const at = value.indexOf(":");
          if (at > 0) onTag({ tone: value.slice(0, at) as KitchenTagChange["tone"], label: value.slice(at + 1) }, true);
        }} />
    </div>
  );
}

function LineFields({ data, changes, onChange, line, handle }: FormProps & { line: KitchenBeoLine; handle: ReactNode }) {
  const name = line.name.trim() || "New Dish";
  const noQuantity = useCopy("kitchen-event-menu.edit.no-quantity", "TBD");
  const kitchenNote = useCopy("kitchen-event-menu.edit.kitchen-note", "Kitchen Note");
  const set = (values: Parameters<typeof setLine>[3]) => onChange((now) => setLine(data, now, line.key, values));
  return (
    <div className={clsx("kitchen-edit-line", line.hidden && "kitchen-edit-line--hidden")} data-kitchen-line={line.key}>
      {handle}
      <input className="kitchen-edit-line__quantity" aria-label={`Quantity of ${name}`} inputMode="decimal" maxLength={20} data-copy-id="kitchen-event-menu.edit.no-quantity" placeholder={noQuantity} value={line.amount.quantity} onChange={(event) => set({ amount: { quantity: event.target.value } })} />
      <Dropdown variant="field" className="kitchen-edit-line__unit" aria-label={`Unit of ${name}`} value={line.amount.unit} options={units} onValueChange={(unit) => set({ amount: { unit: unit as KitchenUnit } })} />
      <input className="kitchen-edit-line__name" aria-label={`Name of ${name}`} maxLength={200} required value={line.name} onChange={(event) => set({ name: event.target.value })} />
      <TagsField line={line} name={name} recipes={(tag) => isOwnTag(data, changes, line.key, tag)} onTag={(tag, on) => onChange((now) => setTag(data, now, line.key, tag, on))} />
      <HideOrRemove name={name} added={line.added} hidden={line.hidden} onHide={(hidden) => set({ hidden })} onRemove={() => onChange((now) => removeDish(now, line.key))} />
      <AutoGrowTextarea className="kitchen-edit-line__note" aria-label={`Kitchen Note of ${name}`} data-copy-id="kitchen-event-menu.edit.kitchen-note" placeholder={kitchenNote} maxLength={1000} value={line.notes} onChange={(event) => set({ notes: event.target.value })} />
      <div className="kitchen-edit-line__state">
        {line.hidden && <HiddenMark />}
        <Mark of={line} />
        <EventValues values={line.event} />
        <RemovedAllergens removed={line.removedAllergens} />
        {line.edited && <Reset name={name} onReset={() => onChange((now) => resetLine(now, line.key))} />}
      </div>
    </div>
  );
}

function CourseFields({ data, onChange, course, handle }: FormProps & { course: KitchenBeoCourse; handle: ReactNode }) {
  const name = course.name.trim() || "Menu";
  const unnamed = useCopy("kitchen-event-menu.edit.course-name", "Menu");
  const set = (values: Parameters<typeof setCourse>[3]) => onChange((now) => setCourse(data, now, course.key, values));
  return (
    <div className="kitchen-edit-course" data-kitchen-course={course.key}>
      {handle}
      <input className="kitchen-edit-course__name" aria-label={`Name of ${name}`} data-copy-id="kitchen-event-menu.edit.course-name" placeholder={unnamed} maxLength={100} value={course.name} onChange={(event) => set({ name: event.target.value })} />
      <TimeInput compact aria-label={`Time of ${name}`} value={course.time ?? ""} onChange={(event) => set({ time: event.target.value || null })} />
      <Dropdown variant="field" className="kitchen-edit-course__style" aria-label={`Service Style of ${name}`} value={course.style} options={styles} onValueChange={(style) => set({ style: style as KitchenDisplay })} />
      {course.changed && (
        <div className="kitchen-edit-line__state">
          <Mark of={course} />
          <EventValues values={course.event} />
          <Reset name={`the Heading of ${name}`} onReset={() => onChange((now) => resetCourse(now, course.key))} />
        </div>
      )}
    </div>
  );
}

// A dish for this Kitchen BEO only: one of the recipe book, or a typed name.
function AddDish({ course, onChange }: { course: KitchenBeoCourse; onChange: FormProps["onChange"] }) {
  const recipes = useResource(["recipes", "active"], () => recipesApi.list());
  const add = (dish: Omit<Parameters<typeof addDish>[1], "id" | "course">) => onChange((now) => addDish(now, { id: crypto.randomUUID(), course: course.key, ...dish }));
  return (
    <Dropdown variant="add" searchable className="kitchen-edit-add" aria-label={`Add a Dish to ${course.name.trim() || "Menu"}`} value=""
      summary={<><Plus size={14} aria-hidden /><T id="kitchen-event-menu.add-dish">Add a Dish</T></>}
      options={(recipes.data ?? []).map(recipePickOption)}
      creatable={{
        heading: <T id="kitchen-event-menu.add-dish.typed">A Dish Not in the Recipe Book</T>,
        onCreate: (name) => { add({ recipeId: null, name: name.trim() }); return ""; },
      }}
      onValueChange={(id) => {
        const recipe = recipes.data?.find((each) => each.id === id);
        if (recipe) add({ recipeId: recipe.id, name: recipe.name, amount: { quantity: "", unit: recipe.piecesPerGuest ? "pieces" : "servings" }, allergens: recipe.allergens, dietaryTags: recipe.dietaryTags });
      }} />
  );
}

type CourseRow = ReorderRow & { course: KitchenBeoCourse; line?: KitchenBeoLine; last: boolean };

// The courses with their dishes, one list: a dish is dragged, or moved with the
// arrow keys, within its course and into another, a course with its dishes past
// another.
export function CoursesForm(props: FormProps) {
  const { data, changes, onChange } = props;
  const made = kitchenBeo(data, { changes, editing: true }).courses;
  // An event with no dish yet still takes one.
  const courses = made.length ? made : [{ key: "", name: "", time: null, style: "", edited: false, changed: false, event: [], lines: [], notes: [] } satisfies KitchenBeoCourse];
  const rows = courses.flatMap((course): CourseRow[] => [
    { id: courseRow(course.key), name: course.name.trim() || "Menu", heading: true, course, last: !course.lines.length },
    ...course.lines.map((line, index) => ({ id: line.key, name: line.name.trim() || "New Dish", course, line, last: index === course.lines.length - 1 })),
  ]);
  return (
    <ReorderList rows={rows} label="Courses and Dishes" className="kitchen-edit-list"
      rowProps={(row) => ({ className: clsx(row.heading ? "kitchen-edit-row--course" : "kitchen-edit-row--line", row.last && "kitchen-edit-row--last") })}
      onReorder={(ids, id) => {
        onChange((now) => setOrder(data, now, ids, id));
        return Promise.resolve(true);
      }}>
      {(row, handle) => (
        <>
          {row.line ? <LineFields {...props} line={row.line} handle={handle} /> : <CourseFields {...props} course={row.course} handle={handle} />}
          {row.last && <AddDish course={row.course} onChange={onChange} />}
        </>
      )}
    </ReorderList>
  );
}

// Food Ready By is no change of the Kitchen BEO's: it is the event's one time.
export function FoodReadyField({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  return (
    <>
      <TimeInput aria-label="Food Ready By" value={value ?? ""} onChange={(event) => onChange(event.target.value || null)} />
      <small className="kitchen-event-value"><T id="kitchen-event-menu.food-ready-by.note">This is the event's one time for it: a change here shows everywhere.</T></small>
    </>
  );
}

function DrinkFields({ data, onChange, drink }: FormProps & { drink: KitchenBeoDrink }) {
  const name = drink.name.trim() || "New Drink";
  const quantity = useCopy("kitchen-event-menu.edit.drink-quantity", "Quantity");
  const set = (values: Parameters<typeof setDrink>[3]) => onChange((now) => setDrink(data, now, drink.key, values));
  return (
    <li className={clsx("kitchen-edit-drink", drink.hidden && "kitchen-edit-line--hidden")} data-kitchen-drink={drink.key}>
      <input aria-label={`Name of ${name}`} maxLength={200} required value={drink.name} onChange={(event) => set({ name: event.target.value })} />
      <input aria-label={`Quantity of ${name}`} data-copy-id="kitchen-event-menu.edit.drink-quantity" placeholder={quantity} maxLength={60} value={drink.amount} onChange={(event) => set({ amount: event.target.value })} />
      <HideOrRemove name={name} added={isAdded(drink.key)} hidden={drink.hidden} onHide={(hidden) => set({ hidden })} onRemove={() => onChange((now) => removeDrink(now, drink.key))} />
      {(drink.hidden || drink.edited || drink.added) && (
        <div className="kitchen-edit-line__state">
          {drink.hidden && <HiddenMark />}
          <Mark of={drink} />
          <EventValues values={drink.event} />
          {drink.edited && <Reset name={name} onReset={() => onChange((now) => resetDrink(now, drink.key))} />}
        </div>
      )}
    </li>
  );
}

export function DrinksForm(props: FormProps) {
  const { data, changes, onChange } = props;
  const recipes = useResource(["recipes", "active"], () => recipesApi.list());
  const { drinks } = kitchenBeo(data, { changes, editing: true });
  const add = (name: string) => onChange((now) => addDrink(now, { id: crypto.randomUUID(), name }));
  return (
    <Section title={<DrinksTitle />}>
      <ul className="kitchen-drinks" aria-label="Non-Alcoholic Drinks">
        {drinks.map((drink) => <DrinkFields key={drink.key} {...props} drink={drink} />)}
      </ul>
      <Dropdown variant="add" searchable className="kitchen-edit-add" aria-label="Add a Drink" value=""
        summary={<><Plus size={14} aria-hidden /><T id="kitchen-event-menu.add-drink">Add a Drink</T></>}
        options={(recipes.data ?? []).filter(isDrinkRecipe).map(recipePickOption)}
        creatable={{
          heading: <T id="kitchen-event-menu.add-drink.typed">A Drink Not in the Recipe Book</T>,
          onCreate: (name) => { add(name.trim()); return ""; },
        }}
        onValueChange={(id) => {
          const recipe = recipes.data?.find((each) => each.id === id);
          if (recipe) add(recipe.name);
        }} />
    </Section>
  );
}

// The notes as plain text, for this Kitchen BEO only.
export function NotesForm({ data, changes, onChange }: FormProps) {
  const { notes } = kitchenBeo(data, { changes, editing: true });
  return (
    <Section title={<NotesTitle />}>
      <AutoGrowTextarea aria-label="Notes" rows={4} maxLength={20_000} value={notes.text} onChange={(event) => onChange((now) => setNotes(data, now, event.target.value))} />
      {notes.edited && (
        <div className="kitchen-edit-line__state">
          <Mark of={notes} />
          {notes.event !== null && <EventValues values={[notes.event]} />}
          <Reset name="Notes" onReset={() => onChange((now) => ({ ...now, notes: null }))} />
        </div>
      )}
    </Section>
  );
}
