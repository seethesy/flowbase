import type { ReactNode } from "react";
import {
  beoDrinkCourses, beoDrinkItemLine, displayTimeRange, isDrinkCourse, staffLine, type BeoContact, type BeoContent,
} from "../../../shared/beo";
import { beoContacts } from "../../../shared/beo-model";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { T } from "../../app/copy";

// The parts of a BEO that are its event's own records, read-only in the BEO
// editor: contacts, menu, drinks, staff and pull lists, what is still open or to
// be decided marked. Contacts arrive already limited to what the reader may see.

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

function Courses({ courses }: { courses: BeoContent["foodSetup"]["courses"] }) {
  return courses.map((course) => (
    <div key={course.course} className="structured-beo-group">
      <h4 className="doc-label">{course.course}</h4>
      <ol className="beo-list">
        {course.lines.map((line, index) => (
          <li key={`${line.name}${index}`}>
            <span>{line.name} × {line.tbd || line.quantity === null ? <Tbd /> : line.quantity}</span>
            <small>
              {[line.notes, ...line.dietaryTags.map((tag) => `*${tag}`), ...line.allergens.map((allergen) => `**${allergen} allergy`)].filter(Boolean).join(", ")}
            </small>
          </li>
        ))}
      </ol>
    </div>
  ));
}

export function EventMenu({ content }: { content: BeoContent }) {
  const { leavesKitchenTime, courses, allergens, dietaryTags } = content.foodSetup;
  const food = courses.filter((course) => !isDrinkCourse(course.course));
  return (
    <div className="structured-beo-part">
      {leavesKitchenTime && <Hint><T id="event-beo.event-beo-section.food-leaves-the-kitchen-at" values={{ leavesKitchenTime: formatBusinessTime(leavesKitchenTime) }}>{"Food leaves the kitchen at {leavesKitchenTime}."}</T></Hint>}
      {food.length === 0 && <Hint><T id="event-beo.event-beo-section.no-dishes-yet">No dishes yet.</T></Hint>}
      <Courses courses={food} />
      {allergens.length > 0 && <Hint><strong><T id="event-beo.event-beo-section.allergens">Allergens:</T></strong> {allergens.join(", ")}</Hint>}
      {dietaryTags.length > 0 && <Hint><strong><T id="event-beo.event-beo-section.dietary">Dietary:</T></strong> {dietaryTags.join(", ")}</Hint>}
    </div>
  );
}

// The event's drink packages and their items once it has them, else its drink courses.
export function EventDrinks({ content }: { content: BeoContent }) {
  const courses = beoDrinkCourses(content);
  const groups = content.drinks
    ? [
        ...content.drinks.packages.map((pack) => ({ key: pack.name, name: pack.name as ReactNode, items: pack.items.map(beoDrinkItemLine) })),
        ...(content.drinks.others.length
          ? [{ key: "Other drinks", name: <T id="event-beo.event-beo-section.other-drinks">Other drinks</T>, items: content.drinks.others.map(beoDrinkItemLine) }]
          : []),
      ]
    : [];
  return (
    <div className="structured-beo-part">
      {groups.length === 0 && courses.length === 0 && <Hint><T id="event-beo.event-beo-section.no-drinks-yet">No drinks yet.</T></Hint>}
      <Courses courses={courses} />
      {groups.map((group) => (
        <div key={group.key} className="structured-beo-group" data-drink-package={group.key}>
          <h4 className="doc-label">{group.name}</h4>
          <ol className="beo-list">{group.items.map((item, index) => <li key={`${item}${index}`}>{item}</li>)}</ol>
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

export function EventPullLists({ content }: { content: BeoContent }) {
  return (
    <div className="structured-beo-part">
      {content.pullLists.length === 0 && <Hint><T id="event-beo.event-beo-section.no-pull-list-yet">No pull list yet. It is built when the event is booked.</T></Hint>}
      {content.pullLists.map((list) => (
        <div key={list.location} className="structured-beo-group table-scroll">
          <h4 className="doc-label">{list.location}</h4>
          <table className="doc-table" aria-label={`Pull list: ${list.location}`}>
            <thead>
              <tr>
                <th><T id="event-beo.event-beo-section.left">Left</T></th>
                <th><T id="event-beo.event-beo-section.qty">Qty</T></th>
                <th><T id="event-beo.event-beo-section.item">Item</T></th>
                <th><T id="event-beo.event-beo-section.unload">Unload</T></th>
              </tr>
            </thead>
            <tbody>
              {list.lines.map((line, index) => (
                <tr key={`${line.name}${index}`}>
                  <td>{line.left ? "☑" : "☐"}</td>
                  <td>{line.tbd || line.quantity === null ? <Tbd /> : line.quantity}</td>
                  <td>{line.name}</td>
                  <td>{line.unload || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
