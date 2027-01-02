import { Dropdown } from "../../components/ui/Dropdown";
import { useId, useState, type ReactNode } from "react";
import { BUDGET_MAX, SOCIAL_HANDLE_MAX, defaultLeadSources, leadEventTypeOptions, leadOpens, socialLeadSources, type Lead } from "../../../shared/leads";
import { leadsApi } from "../../services/leads";
import { useBusinessSettings } from "../../services/settings";
import { AddField, created, FormDrawer, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { useListLabels } from "../common/list-fields";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { leadScope } from "../../../shared/policy";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import { SalespeoplePicker } from "../events/event-salesperson";
import "./leads.css";

const wholeNumber = /^\d+$/;

type Required = "source" | "name";

// One titled part of the Optional group (Contact, Event).
function OptionalPart({ title, children }: { title: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="new-lead__part" aria-labelledby={id}>
      <h4 className="new-lead__part-title" id={id}>{title}</h4>
      <div className="new-lead__row">{children}</div>
    </section>
  );
}

// Manual lead entry ("New lead"), an add form laid out to work on a phone:
// a Required box (Source, starting as Phone, and Name, with Handle beside
// them for a social source), then the optional Contact and Event parts,
// Salespeople and Notes. Event type is picked from Company settings › Setup › Lists › Event
// types, without Internal. Duplicate checks run when it is saved; possible
// duplicates then show in the Duplicates tab. `initialSource` presets the
// source ("New social lead" on Marketing › Influencers).
export function NewLeadForm({
  onClose,
  onCreated,
  initialSource,
}: {
  onClose: () => void;
  onCreated: (lead: Lead) => void;
  initialSource?: string;
}) {
  const listed = useListLabels("lead_source");
  const sources = listed.length ? listed : [...defaultLeadSources];
  const [source, setSource] = useState(
    (initialSource && sources.includes(initialSource) ? initialSource : undefined)
      ?? sources.find((value) => value === "Phone") ?? sources[0] ?? "",
  );
  const social = (socialLeadSources as readonly string[]).includes(source);
  const [socialHandle, setSocialHandle] = useState("");
  const handlePlaceholder = useCopy("lead-entry.new-lead-form.social-handle.placeholder", "@name");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [guests, setGuests] = useState("");
  const [location, setLocation] = useState("");
  const [eventType, setEventType] = useState("");
  const eventTypes = leadEventTypeOptions(useBusinessSettings().lists.event_type, eventType);
  const [budget, setBudget] = useState("");
  const [notes, setNotes] = useState("");
  // The salespeople, for whoever sees every lead (a salesperson's
  // own lead is theirs).
  const [salespeopleIds, setSalespeopleIds] = useState<string[]>([]);
  const { actor } = usePermissions();
  const picksSalespeople = Boolean(actor && leadScope(actor) === "all");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  const required = useRequiredFields<Required>({ source: Boolean(source), name: Boolean(name.trim()) });
  const { missing, shows } = required;
  const submit = async () => {
    if (!required.attempt()) return document.getElementById(`${id}-${missing[0]}`)?.focus();
    if (guests.trim() && !wholeNumber.test(guests.trim()))
      return setError("Guests must be a whole number.");
    setSaving(true);
    setError("");
    try {
      const lead = await leadsApi.create({
          source,
          name,
          phone,
          email,
          eventDate: eventDate || null,
          guestCount: guests.trim() ? Number(guests) : null,
          location,
          eventType,
          // Any text, as the client put it.
          budget,
          // The lead's first note, "Lead notes".
          notes: paragraphsDoc(notes),
          socialHandle: social ? socialHandle : "",
          ...(picksSalespeople && salespeopleIds.length ? { salespeopleIds } : {}),
      });
      return created({
        lead: <T id="lead-entry.new-lead-form.lead-added">Lead added</T>,
        name: lead.name,
        href: leadOpens(lead),
        id: lead.id,
        done: () => { onCreated(lead); onClose(); },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const errorOf: Record<Required, ReactNode> = {
    source: <T id="lead-entry.new-lead-form.source-missing">Choose a source.</T>,
    name: <T id="lead-entry.new-lead-form.name-missing">{"Enter the lead's name."}</T>,
  };
  const nameOf: Record<Required, string> = { source: "Source", name: "Name" };
  const errorProps = (key: Required) => ({ error: shows(key) ? errorOf[key] : undefined, errorId: `${id}-${key}-error` });
  const invalid = (key: Required) => ({ "aria-invalid": shows(key) || undefined, "aria-describedby": shows(key) ? `${id}-${key}-error` : undefined });
  return (
    <FormDrawer
      add
      onClose={onClose}
      className="new-lead-form"
      usage="lead.save"
      title={<T id="lead-entry.new-lead-form.new-lead">New Lead</T>}
      onSubmit={() => submit()}
      error={error}
      saving={saving}
      // Nothing red until the first Create lead.
      footerNote={<RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={<T id="lead-entry.new-lead-form.create-lead">Create Lead</T>}
      cancelLabel={<T id="lead-entry.new-lead-form.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <div className="new-lead__row">
          <AddField label={<T id="lead-entry.new-lead-form.source">Source</T>} htmlFor={`${id}-source`} required {...errorProps("source")}>
            <Dropdown id={`${id}-source`} value={source} required onChange={(e) => setSource(e.target.value)} {...invalid("source")}>
              {sources.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </Dropdown>
          </AddField>
          <AddField label={<T id="lead-entry.new-lead-form.name">Name</T>} htmlFor={`${id}-name`} required {...errorProps("name")}>
            <input id={`${id}-name`} aria-required="true" value={name} onChange={(e) => setName(e.target.value)} {...invalid("name")} />
          </AddField>
          {social && (
            <AddField label={<T id="lead-entry.new-lead-form.social-handle">Handle</T>} htmlFor={`${id}-handle`}>
              <input
                id={`${id}-handle`}
                maxLength={SOCIAL_HANDLE_MAX}
                placeholder={handlePlaceholder} data-copy-id="lead-entry.new-lead-form.social-handle.placeholder"
                value={socialHandle}
                onChange={(e) => setSocialHandle(e.target.value)}
              />
            </AddField>
          )}
        </div>
      </RequiredGroup>
      {required.tried && <MissingBanner count={missing.length}>
        <T id="lead-entry.new-lead-form.banner" values={{ fields: missing.map((key) => nameOf[key]).join(" and ") }}>{"Fill in {fields} to create the lead."}</T>
      </MissingBanner>}
      <OptionalGroup>
        <OptionalPart title={<T id="lead-entry.new-lead-form.contact">Contact</T>}>
          <AddField label={<T id="lead-entry.new-lead-form.phone">Phone</T>} htmlFor={`${id}-phone`}>
            <input id={`${id}-phone`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </AddField>
          <AddField label={<T id="lead-entry.new-lead-form.email">Email</T>} htmlFor={`${id}-email`}>
            <input id={`${id}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </AddField>
        </OptionalPart>
        <OptionalPart title={<T id="lead-entry.new-lead-form.event">Event</T>}>
          <AddField label={<T id="lead-entry.new-lead-form.event-date">Event Date</T>} htmlFor={`${id}-event-date`}>
            <input id={`${id}-event-date`} type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
          </AddField>
          <AddField label={<T id="lead-entry.new-lead-form.guests">Guests</T>} htmlFor={`${id}-guests`}>
            <input id={`${id}-guests`} inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value)} />
          </AddField>
          {/* Picked from the Event types list only; nothing is typed. */}
          <AddField label={<T id="lead-entry.new-lead-form.event-type">Event Type</T>} htmlFor={`${id}-event-type`}>
            <Dropdown id={`${id}-event-type`} value={eventType} onValueChange={setEventType}
              options={[
                { value: "", label: <T id="lead-entry.new-lead-form.event-type-none">Not set</T>, text: "Not set" },
                ...eventTypes.map((type) => ({ value: type, label: type, text: type })),
              ]} />
          </AddField>
          <AddField label={<T id="lead-entry.new-lead-form.location">Location</T>} htmlFor={`${id}-location`}>
            <input id={`${id}-location`} value={location} onChange={(e) => setLocation(e.target.value)} />
          </AddField>
          <AddField label={<T id="lead-entry.new-lead-form.budget-text">Budget</T>} htmlFor={`${id}-budget`}>
            <input id={`${id}-budget`} maxLength={BUDGET_MAX} value={budget} onChange={(e) => setBudget(e.target.value)} />
          </AddField>
        </OptionalPart>
        {picksSalespeople && (
          <AddField label={<T id="lead-entry.new-lead-form.salespeople">Salespeople</T>}>
            <SalespeoplePicker value={salespeopleIds} onChange={setSalespeopleIds} />
          </AddField>
        )}
        <AddField label={<T id="lead-entry.new-lead-form.notes">Notes</T>} htmlFor={`${id}-notes`}>
          <textarea id={`${id}-notes`} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </AddField>
      </OptionalGroup>
    </FormDrawer>
  );
}
