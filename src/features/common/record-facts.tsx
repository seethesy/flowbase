import type { ReactNode } from "react";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { Lead } from "../../../shared/leads";
import { formatPhone } from "../../../shared/phone";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { RecordBubble } from "../../components/shared";
import { clientsApi, venuesApi } from "../../services/core";
import { date as formatDate, time } from "../events/event-format";

// The facts a lead, its event and their documents show in At a glance: Client,
// Date and Venue look the same on every page. Each fact is a value with an
// optional line or lines under it, made from plain data, so any page can show
// it; useRecordFacts fills them in from an event or a lead.
export type Fact = { value: ReactNode; subline?: ReactNode };

export const notSet = <span className="not-set"><T id="document-page.facts.not-set">Not set</T></span>;

// A phone or email the viewer may not see comes from the API as null: it is
// left out like a missing one, with nothing in its place.
export type ContactDetails = { phone?: string | null; email?: string | null };

// The phone to tap and call, then the email to tap and write to.
export function ContactLines({ phone, email }: ContactDetails) {
  return <>
    {phone && <a className="glance-line" href={`tel:${phone.replace(/[^\d+,;]/g, "")}`}>{formatPhone(phone)}</a>}
    {email && <a className="glance-line" title={email} href={`mailto:${email}`}>{email}</a>}
  </>;
}

// The Client field: the client's record link, or whoever inquired as plain text
// while there is no client record, with how to reach them under it.
export function clientFact({ clientId, name, contact, empty = notSet }: {
  clientId?: string | null;
  name?: string | null;
  contact?: ContactDetails | null;
  empty?: ReactNode;
}): Fact {
  if (!name) return { value: empty };
  return {
    value: clientId ? <RecordBubble kind="client" id={clientId}>{name}</RecordBubble> : name,
    subline: contact?.phone || contact?.email ? <ContactLines {...contact} /> : null,
  };
}

const times = (start: string, end: string | null | undefined) => `${time(start)}${end ? `–${time(end)}` : ""}`;

// The Date field: the date, its start and end time under it.
export function dateFact({ date, startTime, endTime, empty = notSet }: {
  // "YYYY-MM-DD", and "HH:mm" times.
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  empty?: ReactNode;
}): Fact {
  if (!date) return { value: empty };
  return { value: formatDate(date), subline: startTime ? times(startTime, endTime) : null };
}

// The Venue field: the venue with its address under it, or whichever of the two
// there is.
export function venueFact({ venue, address, empty = notSet }: {
  venue?: { id: string; name: string } | null;
  address?: string | null;
  empty?: ReactNode;
}): Fact {
  return venue
    ? { value: <RecordBubble kind="venue" id={venue.id}>{venue.name}</RecordBubble>, subline: address || null }
    : { value: address || empty };
}

// The contact a client is reached through: the record's point of contact, else
// the client's first.
export const clientContact = (client: Client | undefined, pocContactId?: string | null): ContactDetails | undefined =>
  client?.contacts.find((each) => each.id === pocContactId) ?? client?.contacts[0];

export type RecordFact = "event" | "client" | "date" | "venue" | "guests";
export type RecordFacts = Record<RecordFact, Fact>;

// Event, Client, Date, Venue and Guests of an event, or, with no event yet, of
// its lead. An empty one reads "Not set", and a dash while they load.
export function useRecordFacts({ event, lead, clientId, loading = false }: {
  event: FlowEvent | undefined;
  lead?: Lead;
  loading?: boolean;
  // The record's own client, where neither names one.
  clientId?: string | null;
}): RecordFacts {
  const { can } = usePermissions();
  const id = event ? event.client?.id : lead?.clientId ?? clientId;
  const record = useResource(["clients", id ?? ""], () => clientsApi.get(id!), { enabled: Boolean(id) && can("clients.read"), skipOutdated: true });
  const leadVenueId = event ? null : lead?.venueId;
  const leadVenue = useResource(["venues", leadVenueId ?? ""], () => venuesApi.get(leadVenueId!), { enabled: Boolean(leadVenueId) && can("venues.read"), skipOutdated: true }).data;
  const empty = loading ? "—" : notSet;

  // Whoever inquired, on a record with no client yet.
  const asked = event ? event.lead && { ...event.lead, name: event.lead.contactName } : lead;
  const client = record.data;
  const clientName = event?.client?.name ?? client?.name;
  return {
    event: { value: event ? <RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble> : loading ? "—" : <span className="not-set"><T id="document-page.facts.no-event">None yet</T></span> },
    client: id && clientName
      ? clientFact({ clientId: id, name: clientName, contact: clientContact(client, event ? event.pocContactId : lead?.pocContactId) })
      // Their own details wait until it is known whether the record has any.
      : clientFact({ name: asked?.name, contact: record.loading ? null : asked, empty }),
    date: event
      ? dateFact({ date: event.dateTbd ? null : event.date, startTime: event.startTime, endTime: event.endTime })
      : dateFact({ date: lead?.eventDate, startTime: lead?.eventTime, endTime: lead?.eventEndTime, empty }),
    venue: venueFact({ venue: event ? event.venue : leadVenue, address: event ? event.address : lead?.location || leadVenue?.address, empty }),
    guests: { value: (event ? event.guestCount : lead?.guestCount) ?? empty },
  };
}
