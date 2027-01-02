import type { ReactNode } from "react";
import type { ClientContactChange } from "../../../shared/core-records";
import { formatPhone } from "../../../shared/phone";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { allPages, clientsApi, venuesApi } from "../../services/core";
import { AddressInput } from "../events/address-input";
import { EventClientInput } from "../events/event-client-input";
import { typedOption, useTypedName } from "./typed-name";
import { clientContact, notSet } from "./record-facts";
import "./record-boxes.css";

// The boxes of the Client, Date and Venue fields while a lead's, an event's or
// an Operations page is in Edit: the same on each, under the field's own label
// in At a glance, each box with a small label of its own.

export function EditBox({ label, children, hint, named = false, field, error }: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  // The field's own label says the same, so this one isn't shown.
  named?: boolean;
  // The draft's name for the box, and what stops the save, under it.
  field?: string;
  error?: ReactNode;
}) {
  return (
    <div className="edit-box" data-edit-field={field} data-missing={error ? "" : undefined}>
      <span className={named ? "edit-box__label edit-box__label--named" : "edit-box__label"}>{label}</span>
      {children}
      {error && <small role="alert" className="edit-box__error">{error}</small>}
      {hint && <small className="edit-box__hint">{hint}</small>}
    </div>
  );
}

// The Client field's part of a page's draft. `name`, `phone` and `email` are the
// lead's own, what its Client field shows with no client record; `contact` is
// what was typed over the phone and email of the client's contact.
export type ClientDraft = {
  // "" for no client record.
  clientId: string;
  pocContactId: string | null;
  name: string;
  phone: string;
  email: string;
  contact: ClientContactChange | null;
};

// A value typed over the contact's: the value the person started from goes with
// it, and one typed back to it is no change.
export function typedOver(contact: ClientContactChange | null, key: "phone" | "email", value: string, stored: string): ClientContactChange | null {
  const was = { ...contact?.was, [key]: contact?.was?.[key] ?? stored };
  const next: ClientContactChange = { ...contact, [key]: value, was };
  if (value === was[key]) {
    delete next[key];
    delete next.was![key];
  }
  return next.phone === undefined && next.email === undefined ? null : next;
}

export function ClientBoxes({ draft, onChange, typed, picksContact = false, contactHidden = false, shows = () => true, value }: {
  draft: ClientDraft;
  onChange: (change: Partial<ClientDraft>) => void;
  // The record has a lead that keeps a typed name, phone and email; without one
  // it takes a client record only.
  typed: boolean;
  // An event picks the client's point of contact here too.
  picksContact?: boolean;
  // Contact details this person may not see.
  contactHidden?: boolean;
  // Whether the lead's own phone or email is in use (Company settings › Setup › Events › Fields).
  shows?: (key: "phone" | "email") => boolean;
  // The field as it reads outside Edit, for whoever can't pick a client.
  value: ReactNode;
}) {
  const { can } = usePermissions();
  const { clientId, pocContactId } = draft;
  const picks = can("clients.read");
  const client = useResource(["clients", clientId], () => clientsApi.get(clientId), { enabled: Boolean(clientId) && picks });
  const contact = clientId && client.data?.id === clientId ? clientContact(client.data, pocContactId) : undefined;
  const label = <T id="record-boxes.client">Client Record or Name</T>;
  const pick = (change: { clientId: string; pocContactId: string | null }) => onChange({ ...change, contact: null });
  const phoneLabel = <T id="record-boxes.phone">Phone</T>;
  const emailLabel = <T id="record-boxes.email">Email</T>;
  return <>
    {picks ? (
      <EditBox label={label}>
        <EventClientInput only="client" label="Client Record or Name" clientId={clientId} pocContactId={pocContactId} onChange={pick} adds={picksContact}
          typed={typed ? { name: draft.name, onType: (name) => onChange({ name, clientId: "", pocContactId: null, contact: null }) } : undefined} />
      </EditBox>
    ) : clientId || !typed ? <EditBox label={label}><strong className="field-value">{value}</strong></EditBox> : (
      <EditBox label={label}>
        <input aria-label="Client Record or Name" maxLength={200} value={draft.name} onChange={(event) => onChange({ name: event.target.value })} />
      </EditBox>
    )}
    {picks && picksContact && clientId && (
      <EditBox label={<T id="record-boxes.point-of-contact">Point of Contact</T>}>
        <EventClientInput only="contact" clientId={clientId} pocContactId={pocContactId} onChange={pick} />
      </EditBox>
    )}
    {contact && contact.phone !== null && contact.email !== null && (can("clients.write") ? <>
      <EditBox label={phoneLabel}>
        <input aria-label="Phone" type="tel" maxLength={40} value={draft.contact?.phone ?? contact.phone ?? ""}
          onChange={(event) => onChange({ contact: typedOver(draft.contact, "phone", event.target.value, contact.phone ?? "") })} />
      </EditBox>
      <EditBox label={emailLabel} hint={<T id="record-boxes.saved-to-client">{"Saved to the client's record"}</T>}>
        <input aria-label="Email" type="email" value={draft.contact?.email ?? contact.email ?? ""}
          onChange={(event) => onChange({ contact: typedOver(draft.contact, "email", event.target.value, contact.email ?? "") })} />
      </EditBox>
    </> : <>
      <EditBox label={phoneLabel}><strong className="field-value">{contact.phone ? formatPhone(contact.phone) : notSet}</strong></EditBox>
      <EditBox label={emailLabel}><strong className="field-value">{contact.email || notSet}</strong></EditBox>
    </>)}
    {!clientId && typed && !contactHidden && <>
      {shows("phone") && <EditBox label={phoneLabel}>
        <input aria-label="Phone" type="tel" maxLength={40} value={draft.phone} onChange={(event) => onChange({ phone: event.target.value })} />
      </EditBox>}
      {shows("email") && <EditBox label={emailLabel}>
        <input aria-label="Email" type="email" value={draft.email} onChange={(event) => onChange({ email: event.target.value })} />
      </EditBox>}
    </>}
  </>;
}

// "YYYY-MM-DD" and "HH:mm" as typed, "" for none.
export type DateDraft = { date: string; startTime: string; endTime: string };
export function DateBoxes({ draft, onChange, required = false, missing = {} }: {
  draft: DateDraft;
  onChange: (change: Partial<DateDraft>) => void;
  required?: boolean;
  // Why the page can't be saved, for the box it is about.
  missing?: { date?: ReactNode; startTime?: ReactNode };
}) {
  return <>
    <EditBox named label={<T id="record-boxes.date">Date</T>} field="date" error={missing.date}>
      <input aria-label="Date" type="date" required={required} aria-invalid={missing.date ? true : undefined} value={draft.date} onChange={(event) => onChange({ date: event.target.value })} />
    </EditBox>
    <div className="edit-box-pair">
      <EditBox label={<T id="record-boxes.start">Start</T>} field="startTime" error={missing.startTime}>
        <TimeInput aria-label="Start Time" compact required={required} value={draft.startTime} onChange={(event) => onChange({ startTime: event.target.value })} />
      </EditBox>
      <EditBox label={<T id="record-boxes.end">End</T>}>
        <TimeInput aria-label="End Time" compact value={draft.endTime} onChange={(event) => onChange({ endTime: event.target.value })} />
      </EditBox>
    </div>
  </>;
}

// "" for no venue record. An empty address is the venue record's.
export type VenueDraft = { venueId: string; address: string };
type VenueAddress = { id: string; address: string };

// Picking a venue takes its address along, unless the one there was typed for
// this record.
export const withVenue = (draft: VenueDraft, venueId: string, venues: readonly VenueAddress[]): VenueDraft => {
  const addressOf = (id: string) => venues.find((venue) => venue.id === id)?.address ?? "";
  const own = draft.address.trim() !== "" && draft.address !== addressOf(draft.venueId);
  return { venueId, address: own ? draft.address : addressOf(venueId) };
};
// A venue with no record is kept by name in the address, before a street typed
// for this record.
export const withVenueName = (draft: VenueDraft, name: string, venues: readonly VenueAddress[]): VenueDraft => {
  const { address } = withVenue(draft, "", venues);
  return { venueId: "", address: [name.trim(), address].filter(Boolean).join(", ") };
};

export function VenueBoxes({ draft, onChange, showsAddress = true }: { draft: VenueDraft; onChange: (change: VenueDraft) => void; showsAddress?: boolean }) {
  const { can } = usePermissions();
  const search = useCopy("events.new-event.venue.placeholder", "Search venues");
  const names = useTypedName();
  const picks = can("venues.read");
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true, enabled: picks });
  const listed = venues.data ?? [];
  return <>
    {picks && <EditBox label={<T id="record-boxes.venue">Venue Record or Name</T>}>
      <Dropdown aria-label="Venue Record or Name" variant="field" searchable value={draft.venueId} placeholder={search} onQueryChange={names.search}
        options={[
          { value: "", label: <T id="record-boxes.no-venue">No venue record</T>, text: "No venue record" },
          ...listed.map((venue) => ({ value: venue.id, label: venue.name, text: venue.name })),
          ...(showsAddress ? typedOption(names.text, listed.map((venue) => venue.name)) : []),
        ]}
        onValueChange={(value) => {
          const name = names.typedIn(value);
          onChange(name === null ? withVenue(draft, value, listed) : withVenueName(draft, name, listed));
        }} />
    </EditBox>}
    {showsAddress && <EditBox label={<T id="record-boxes.address">Address</T>}>
      <AddressInput aria-label="Address" value={draft.address} placeholder={listed.find((venue) => venue.id === draft.venueId)?.address}
        onChange={(address) => onChange({ ...draft, address })} />
    </EditBox>}
  </>;
}
