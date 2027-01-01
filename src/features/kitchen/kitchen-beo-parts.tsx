import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { kitchenDisplayLabels, type KitchenDisplay } from "../../../shared/kitchen-menu";
import type { KitchenBeoCourse, KitchenBeoLine, KitchenBeoNote, KitchenBeoTag } from "../../../shared/kitchen-beo";
import type { KitchenEventDrink, KitchenEventMenu } from "../../../shared/kitchen-overview";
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
        {links ? <RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble> : <strong>{line.name}</strong>}
        {(line.category || line.display) && (
          <small className="kitchen-line__facts">
            {line.category}{line.category && line.display && " · "}{line.display && <DisplayLabel display={line.display} />}
          </small>
        )}
        {line.notes && <p className="kitchen-line__note">{line.notes}</p>}
        {line.beoNote && <p className="kitchen-line__note"><em>{line.beoNote}</em></p>}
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

// The course's time and how it is served; nothing for a course with neither.
export function CourseFacts({ course }: { course: Pick<KitchenBeoCourse, "time" | "style"> }) {
  if (!course.time && !course.style) return null;
  return (
    <span className="kitchen-course__facts">
      {course.time && <strong>{time(course.time)}</strong>}
      {course.style && <span><DisplayLabel display={course.style} /></span>}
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
  return facts.filter((fact) => fact.value);
}

export const FoodReadyLabel = () => <T id="kitchen-event-menu.facts.food-ready-by">Food Ready By</T>;
export const FoodReadyTime = ({ data }: { data: Pick<KitchenEventMenu, "foodReadyTime"> }) =>
  data.foodReadyTime ? <>{time(data.foodReadyTime)}</> : <TBD />;

// The side card: when the food must be ready, in the page's largest type, then
// the event's facts.
export function FactsCard({ data }: { data: KitchenEventMenu }) {
  return (
    <section className="panel kitchen-facts" aria-label="Event Facts">
      <dl>
        <div className="kitchen-facts__ready" data-kitchen-fact="food-ready-by">
          <dt><FoodReadyLabel /></dt>
          <dd><FoodReadyTime data={data} /></dd>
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

export function DrinkLine({ drink }: { drink: KitchenEventDrink }) {
  return (
    <li className="kitchen-drink">
      <div>
        {drink.name}
        {drink.beoNote && <p className="kitchen-line__note"><em>{drink.beoNote}</em></p>}
      </div>
      {drink.amount && <strong>{drink.amount}</strong>}
    </li>
  );
}

export function DrinksCard({ drinks }: { drinks: readonly KitchenEventDrink[] }) {
  return (
    <Section title={<DrinksTitle />}>
      <ul className="kitchen-drinks" aria-label="Non-Alcoholic Drinks">
        {drinks.map((drink, index) => <DrinkLine key={drink.key || index} drink={drink} />)}
      </ul>
    </Section>
  );
}

// How many notes the event has and when they last changed.
export function NotesSummary({ data }: { data: KitchenEventMenu }) {
  const { count, updatedAt } = data.notesSummary;
  return (
    <small className="muted">
      <Plural id="kitchen-event-menu.notes.count" count={count} one="{count} note" other="{count} notes" />
      {updatedAt && <> · <T id="kitchen-event-menu.notes.updated" values={{ date: shortBusinessDay(updatedAt) }}>{"updated {date}"}</T></>}
    </small>
  );
}

// The event's Company notes, read-only, folded to their first lines until Show
// All. On paper they are always whole.
export function NotesCard({ data }: { data: KitchenEventMenu }) {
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
  }, [open, data.eventNotes]);
  return (
    <section className="panel kitchen-notes" aria-labelledby="kitchen-notes-title">
      <div className="section-heading"><h2 id="kitchen-notes-title"><NotesTitle /></h2></div>
      <div ref={text} id="kitchen-notes-text" className={clsx("kitchen-notes__text", !open && "kitchen-notes__text--folded")}>
        <RichTextView doc={data.eventNotes} />
      </div>
      <div className="kitchen-notes__foot">
        <NotesSummary data={data} />
        {(cut || open) && (
          <Button variant="outline" aria-expanded={open} aria-controls="kitchen-notes-text" onClick={() => setOpen(!open)}>
            {open ? <T id="kitchen-event-menu.notes.show-less">Show Less</T> : <T id="kitchen-event-menu.notes.show-all">Show All</T>}
          </Button>
        )}
      </div>
    </section>
  );
}
