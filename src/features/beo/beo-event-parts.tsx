import type { ReactNode } from "react";
import {
  beoDrinkCourses, beoDrinkItemLine, displayTimeRange, isDrinkCourse, staffLine, type BeoContact, type BeoContent,
} from "../../../shared/beo";
import { beoContacts } from "../../../shared/beo-model";
import { dishKey, otherDrinkKey, packageKey } from "../../../shared/beo-servings";
import { formatPhone } from "../../../shared/phone";
import { piecesText } from "../../../shared/pieces";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { ServingsBox, ServingsHead, ServingsRate, type Servings } from "./beo-servings";

// The parts of a BEO that are its event's own records, read-only in the BEO
// editor: contacts, menu, drinks and staff, what is still open or to be decided
// marked. Contacts arrive already limited to what the reader may see. The servings
// beside a dish or a drink are the BEO's own; a template without them has none.

export const Tbd = () => <span className="beo-tbd"><T id="event-beo.tbd.tbd">TBD</T></span>;
const Open = () => <span className="beo-open"><T id="event-beo.open.open">OPEN</T></span>;
const Hint = ({ children }: { children: ReactNode }) => <p className="doc-card-hint">{children}</p>;

function Contact({ contact }: { contact: BeoContact }) {
  return (
    <li>
      <strong>{contact.name}</strong> <small>{contact.role}</small>
      {(contact.phone || contact.email) && <small>{[formatPhone(contact.phone), contact.email].filter(Boolean).join(" · ")}</small>}
    </li>
  );
}

export function EventContacts({ content }: { content: BeoContent }) {
  const contacts = beoContacts(content);
  return (
    <div className="structured-beo-group">
      <h4 className="doc-label"><T id="structured-beo.summary.contacts">Contacts</T></h4>
      {contacts.length === 0 && <Hint><T id="structured-beo.summary.no-contacts">No contacts on the event yet.</T></Hint>}
      {contacts.length > 0 && <ul className="beo-list" aria-label="Contacts">{contacts.map((contact, index) => <Contact key={index} contact={contact} />)}</ul>}
      {content.event.contactHidden && <Hint><T id="event-beo.event-beo-section.phone-numbers-and-emails-are">Your role can't see phone numbers and emails.</T></Hint>}
    </div>
  );
}

function Courses({ courses, servings }: { courses: BeoContent["foodSetup"]["courses"]; servings: Servings | null }) {
  return courses.map((course) => (
    <div key={course.course} className="structured-beo-group">
      <h4 className="doc-label">{course.course}</h4>
      <ol className="beo-list">
        {course.lines.map((line, index) => (
          <li key={`${line.name}${index}`} className={servings ? "has-servings" : undefined}>
            <span className="beo-list-text">
              <span>{line.name}{!servings && <> × {line.pieces ? piecesText(line.pieces) : line.tbd || line.quantity === null ? <Tbd /> : line.quantity}</>}</span>
              <small>
                {[line.notes, ...line.dietaryTags.map((tag) => `*${tag}`), ...line.allergens.map((allergen) => `**${allergen} allergy`)].filter(Boolean).join(", ")}
              </small>
            </span>
            {servings && <ServingsBox servings={servings} id={dishKey(line)} />}
          </li>
        ))}
      </ol>
    </div>
  ));
}

export function EventMenu({ content, servings }: { content: BeoContent; servings: Servings | null }) {
  const { leavesKitchenTime, courses, allergens, dietaryTags } = content.foodSetup;
  const food = courses.filter((course) => !isDrinkCourse(course.course));
  return (
    <div className="structured-beo-part">
      {leavesKitchenTime && !servings && <Hint><T id="event-beo.event-beo-section.food-leaves-the-kitchen-at" values={{ leavesKitchenTime: formatBusinessTime(leavesKitchenTime) }}>{"Food leaves the kitchen at {leavesKitchenTime}."}</T></Hint>}
      {food.length === 0 && <Hint><T id="event-beo.event-beo-section.no-dishes-yet">No dishes yet.</T></Hint>}
      {servings && food.length > 0 && <ServingsHead />}
      <Courses courses={food} servings={servings} />
      {allergens.length > 0 && <Hint><strong><T id="event-beo.event-beo-section.allergens">Allergens:</T></strong> {allergens.join(", ")}</Hint>}
      {dietaryTags.length > 0 && <Hint><strong><T id="event-beo.event-beo-section.dietary">Dietary:</T></strong> {dietaryTags.join(", ")}</Hint>}
    </div>
  );
}

// The event's drink packages and their items once it has them, else its drink courses.
export function EventDrinks({ content, servings }: { content: BeoContent; servings: Servings | null }) {
  const courses = beoDrinkCourses(content);
  const groups = content.drinks
    ? [
        ...content.drinks.packages.map((pack) => ({
          key: pack.name, id: packageKey(pack), name: pack.name as ReactNode,
          items: pack.items.map((item) => ({ id: item.ref, text: servings ? [item.name, item.note].filter(Boolean).join(" · ") : beoDrinkItemLine(item), own: null })),
        })),
        ...(content.drinks.others.length
          ? [{
            key: "Other drinks", id: null, name: <T id="event-beo.event-beo-section.other-drinks">Other drinks</T>,
            items: content.drinks.others.map((item) => ({ id: item.id, text: servings ? item.name : beoDrinkItemLine(item), own: otherDrinkKey(item) })),
          }]
          : []),
      ]
    : [];
  return (
    <div className="structured-beo-part">
      {groups.length === 0 && courses.length === 0 && <Hint><T id="event-beo.event-beo-section.no-drinks-yet">No drinks yet.</T></Hint>}
      {servings && (courses.length > 0 || groups.length > 0) && <ServingsHead />}
      <Courses courses={courses} servings={servings} />
      {groups.map((group) => (
        <div key={group.key} className="structured-beo-group" data-drink-package={group.key}>
          <div className={servings && group.id ? "beo-list-head has-servings" : undefined}>
            <span className="beo-list-text">
              <h4 className="doc-label">{group.name}</h4>
              {servings && group.id && <ServingsRate servings={servings} id={group.id} />}
            </span>
            {servings && group.id && <ServingsBox servings={servings} id={group.id} />}
          </div>
          <ol className="beo-list">
            {group.items.map((item, index) => (
              <li key={`${item.id}${index}`} className={servings && item.own ? "has-servings" : undefined}>
                <span className="beo-list-text">{item.text}</span>
                {servings && item.own && <ServingsBox servings={servings} id={item.own} />}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

export function EventStaff({ content }: { content: BeoContent }) {
  const { productionLead, assistantLeads, shifts, openSlots } = content.staff;
  return (
    <div className="structured-beo-part">
      <Hint>
        <T id="event-beo.event-beo-section.production-lead">{"Production lead: "}</T>{productionLead ?? <Open />}
        {assistantLeads.length > 0 && <T id="event-beo.event-beo-section.assistants" values={{ join: assistantLeads.join(", ") }}>{" · Assistants: {join}"}</T>}
      </Hint>
      {shifts.map((shift, index) => (
        <div key={`${shift.kind}${index}`} className="structured-beo-group">
          <h4 className="doc-label">{shift.kindLabel} · {formatBusinessDate(shift.date)} {displayTimeRange(shift.startTime, shift.endTime)}</h4>
          {shift.activities && <p className="structured-beo-text">{shift.activities}</p>}
          <ul className="beo-list">
            {shift.slots.map((slot, at) => <li key={`${slot.label}${at}`} className={slot.assignee ? undefined : "beo-open"}>{staffLine(slot)}</li>)}
          </ul>
        </div>
      ))}
      {openSlots > 0 && <p className="beo-open"><T id="event-beo.event-beo-section.open" values={{ openSlots }}>{"{openSlots} open"}</T></p>}
    </div>
  );
}
