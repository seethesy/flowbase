import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { kitchenDisplayLabels, type KitchenDisplay } from "../../../shared/kitchen-menu";
import type { KitchenBeo, KitchenBeoCourse, KitchenBeoDrink, KitchenBeoLine, KitchenBeoNote, KitchenBeoTag } from "../../../shared/kitchen-beo";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { shortBusinessDay } from "../../../shared/guest-restrictions";
import { formatBusinessWeekdayDate } from "../../../shared/time";
import { LabelT, Plural, T } from "../../app/copy";
import { Button, Section } from "../../components/shared";
import { RecordBubble } from "../../components/shared/record-bubble";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { GuestTag } from "../common/guest-restrictions";
import { time } from "../events/event-format";

// What the Kitchen BEO's page and its printout are made of. Both draw a dish, a
// drink and a note with the same parts, so they say the same.

export const TBD = () => <T id="kitchen-event-menu.menu.to-be-decided">TBD</T>;

export function DisplayLabel({ display }: { display: Exclude<KitchenDisplay, ""> }) {
  return <LabelT id="labels.kitchen-display" value={display}>{kitchenDisplayLabels[display]}</LabelT>;
}

// A course's name; dishes in none stand under "Menu".
export const CourseName = ({ course }: { course: Pick<KitchenBeoCourse, "name"> }) =>
  course.name ? <>{course.name}</> : <T id="kitchen-event-menu.menu.title">Menu</T>;

export function DishTags({ tags }: { tags: readonly KitchenBeoTag[] }) {
  if (!tags.length) return null;
  return (
    <ul className="guest-tags kitchen-line__tags">
      {tags.map((tag) => (
        <li key={`${tag.tone}:${tag.label}`}>
          <GuestTag tone={tag.tone} label={tag.label} mark={tag.tone === "dietary" ? undefined : tag.warning ? "warning" : "plain"} />
        </li>
      ))}
    </ul>
  );
}

// Says that the kitchen changed a part by hand, or that it is on this Kitchen BEO only.
export const EditedMark = () => <span className="kitchen-mark" data-kitchen-mark="edited"><T id="kitchen-event-menu.mark.edited">Edited</T></span>;
export function Mark({ of }: { of: { edited: boolean; added?: boolean } }) {
  if (of.added) return <span className="kitchen-mark" data-kitchen-mark="added"><T id="kitchen-event-menu.mark.added">Added</T></span>;
  return of.edited ? <EditedMark /> : null;
}

// What the event says now beside what the kitchen wrote over it: "Event: 260 servings".
export function EventValues({ values }: { values: readonly string[] }) {
  return values.map((value, index) => (
    <small key={index} className="kitchen-event-value"><T id="kitchen-event-menu.event-value" values={{ value }}>{"Event: {value}"}</T></small>
  ));
}

// Who took an allergen of the recipe's off a dish. Nobody is named before the save.
export function RemovedAllergens({ removed }: { removed: KitchenBeoLine["removedAllergens"] }) {
  return [...new Set(removed.map((tag) => tag.by))].map((by) => {
    const allergens = removed.filter((tag) => tag.by === by).map((tag) => tag.label).join(", ");
    return (
      <small key={by} className="kitchen-event-value">
        {by
          ? <T id="kitchen-event-menu.allergen-removed-by" values={{ name: by, allergens }}>{"Allergen tag removed by {name}: {allergens}"}</T>
          : <T id="kitchen-event-menu.allergen-removed" values={{ allergens }}>{"Allergen tag removed: {allergens}"}</T>}
      </small>
    );
  });
}

// One dish: its quantity and unit at the left, its name with its notes under it,
// and its tags at the right. The page links it to its recipe or menu item; paper
// has no links.
export function DishLine({ line, links }: { line: KitchenBeoLine; links: boolean }) {
  return (
    <li className="kitchen-line" data-kitchen-line={line.key}>
      <span className="kitchen-line__quantity">
        {line.quantity && <strong>{line.quantity === "TBD" ? <TBD /> : line.quantity}</strong>}
        {line.unit && <small>{line.unit}</small>}
      </span>
      <div className="kitchen-line__dish">
        <div className="kitchen-line__name">
          {links && line.recipeId ? <RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble> : <strong>{line.name}</strong>}
          <Mark of={line} />
        </div>
        {(line.category || line.display) && (
          <small className="kitchen-line__facts">
            {line.category}{line.category && line.display && " · "}{line.display && <DisplayLabel display={line.display} />}
          </small>
        )}
        {line.notes && <p className="kitchen-line__note">{line.notes}</p>}
        {line.beoNote && <p className="kitchen-line__note"><em>{line.beoNote}</em></p>}
        <EventValues values={line.event} />
        <RemovedAllergens removed={line.removedAllergens} />
      </div>
      <DishTags tags={line.tags} />
    </li>
  );
}

// A menu group's kitchen note from the event's BEO.
export function GroupNote({ note }: { note: KitchenBeoNote }) {
  return (
    <p className="kitchen-group-note">
      {note.group
        ? <strong><T id="kitchen-event-menu.menu.kitchen-note" values={{ group: note.group }}>{"Kitchen note for {group}:"}</T></strong>
        : <strong><T id="kitchen-event-menu.menu.kitchen-note-menu">Kitchen note:</T></strong>}{" "}
      <em>{note.note}</em>
    </p>
  );
}

// The course's time and how it is served, and whether the kitchen changed its
// heading; nothing for a course with none of it.
export function CourseFacts({ course }: { course: Pick<KitchenBeoCourse, "time" | "style" | "edited" | "event"> }) {
  if (!course.time && !course.style && !course.edited) return null;
  return (
    <span className="kitchen-course__facts">
      {course.time && <strong>{time(course.time)}</strong>}
      {course.style && <span><DisplayLabel display={course.style} /></span>}
      <EventValues values={course.event} />
      <Mark of={course} />
    </span>
  );
}

// A course's card: its dishes, then the kitchen notes of its groups.
export function CourseCard({ course }: { course: KitchenBeoCourse }) {
  const counted = course.lines.some((line) => line.quantity);
  return (
    <section className="panel kitchen-course" aria-label={course.name || "Menu"}>
      <div className="section-heading">
        <h2><CourseName course={course} /></h2>
        <CourseFacts course={course} />
      </div>
      <ul className={clsx("kitchen-lines", !counted && "kitchen-lines--uncounted")}>
        {course.lines.map((line) => <DishLine key={line.key} line={line} links />)}
      </ul>
      {course.notes.map((note) => <GroupNote key={note.group} note={note} />)}
    </section>
  );
}

// The event's facts in the side card's order; one with nothing to say is left out.
export function eventFacts(data: KitchenEventMenu): { id: string; label: ReactNode; value: ReactNode }[] {
  const facts: { id: string; label: ReactNode; value: ReactNode }[] = [
    { id: "servings", label: <T id="kitchen-event-menu.facts.servings">Servings</T>, value: data.servings?.toLocaleString("en-US") },
    { id: "date", label: <T id="kitchen-event-menu.facts.date">Date</T>, value: formatBusinessWeekdayDate(data.date) },
    { id: "event", label: <T id="kitchen-event-menu.facts.event">Event</T>, value: [data.startTime, data.endTime].filter((at) => at).map((at) => time(at!)).join(" – ") },
    { id: "captain", label: <T id="kitchen-event-menu.facts.captain">Captain</T>, value: data.captain },
    { id: "chef", label: <T id="kitchen-event-menu.facts.chef">Chef</T>, value: data.chef },
    { id: "sales-manager", label: <T id="kitchen-event-menu.facts.sales-manager">Sales Manager</T>, value: data.salesManager },
  ];
  return facts.filter(({ value }) => value !== null && value !== undefined && value !== "");
}

export const FoodReadyLabel = () => <T id="kitchen-event-menu.facts.food-ready-by">Food Ready By</T>;
export const FoodReadyTime = ({ data }: { data: Pick<KitchenEventMenu, "foodReadyTime"> }) =>
  data.foodReadyTime ? <>{time(data.foodReadyTime)}</> : <TBD />;

// The side card: when the food must be ready, in the page's largest type, then
// the event's facts. `foodReady` is the form's box for the time.
export function FactsCard({ data, foodReady }: { data: KitchenEventMenu; foodReady?: ReactNode }) {
  return (
    <section className="panel kitchen-facts" aria-label="Event Facts">
      <dl>
        <div className={clsx("kitchen-facts__ready", foodReady && "kitchen-facts__ready--form")} data-kitchen-fact="food-ready-by">
          <dt><FoodReadyLabel /></dt>
          <dd>{foodReady || <FoodReadyTime data={data} />}</dd>
        </div>
        {eventFacts(data).map((fact) => (
          <div key={fact.id} data-kitchen-fact={fact.id}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export const DrinksTitle = () => <T id="kitchen-event-menu.drinks.title">Non-Alcoholic Drinks</T>;
export const NotesTitle = () => <T id="kitchen-event-menu.notes.title">Notes</T>;

export function DrinkLine({ drink }: { drink: KitchenBeoDrink }) {
  return (
    <li className="kitchen-drink" data-kitchen-drink={drink.key}>
      <div>
        {drink.name} <Mark of={drink} />
        {drink.beoNote && <p className="kitchen-line__note"><em>{drink.beoNote}</em></p>}
        <EventValues values={drink.event} />
      </div>
      {drink.amount && <strong>{drink.amount}</strong>}
    </li>
  );
}

export function DrinksCard({ drinks }: { drinks: readonly KitchenBeoDrink[] }) {
  return (
    <Section title={<DrinksTitle />}>
      <ul className="kitchen-drinks" aria-label="Non-Alcoholic Drinks">
        {drinks.map((drink) => <DrinkLine key={drink.key} drink={drink} />)}
      </ul>
    </Section>
  );
}

// How many notes the event has and when they last changed; over them, that the
// kitchen wrote its own.
export function NotesSummary({ data, notes }: { data: KitchenEventMenu; notes: KitchenBeo["notes"] }) {
  const { count, updatedAt } = data.notesSummary;
  if (notes.edited) return <EditedMark />;
  return (
    <small className="muted">
      <Plural id="kitchen-event-menu.notes.count" count={count} one="{count} note" other="{count} notes" />
      {updatedAt && <> · <T id="kitchen-event-menu.notes.updated" values={{ date: shortBusinessDay(updatedAt) }}>{"updated {date}"}</T></>}
    </small>
  );
}

// The event's Company notes, or what the kitchen wrote over them, folded to their
// first lines until Show All. On paper they are always whole.
export function NotesCard({ data, notes }: { data: KitchenEventMenu; notes: KitchenBeo["notes"] }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  // Show All only when the folded notes hide something.
  useLayoutEffect(() => {
    const box = text.current;
    if (!box || open) return;
    const measure = () => setCut(box.scrollHeight > box.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [open, notes.doc]);
  return (
    <section className="panel kitchen-notes" aria-labelledby="kitchen-notes-title">
      <div className="section-heading"><h2 id="kitchen-notes-title"><NotesTitle /></h2></div>
      <div ref={text} id="kitchen-notes-text" className={clsx("kitchen-notes__text", !open && "kitchen-notes__text--folded")}>
        <RichTextView doc={notes.doc} />
        {notes.event !== null && <EventValues values={[notes.event]} />}
      </div>
      <div className="kitchen-notes__foot">
        <NotesSummary data={data} notes={notes} />
        {(cut || open) && (
          <Button variant="outline" aria-expanded={open} aria-controls="kitchen-notes-text" onClick={() => setOpen(!open)}>
            {open ? <T id="kitchen-event-menu.notes.show-less">Show Less</T> : <T id="kitchen-event-menu.notes.show-all">Show All</T>}
          </Button>
        )}
      </div>
    </section>
  );
}
