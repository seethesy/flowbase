import { Dropdown } from "../../components/ui/Dropdown";
import { useState } from "react";
import { BUDGET_MAX, SOCIAL_HANDLE_MAX, defaultLeadSources, socialLeadSources, type Lead } from "../../../shared/leads";
import { leadsApi } from "../../services/leads";
import { FormDrawer, FormField } from "../../components/shared";
import { useListLabels } from "../common/list-fields";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { leadScope } from "../../../shared/policy";
import { SalespeoplePicker } from "../events/event-salesperson";

const wholeNumber = /^\d+$/;

// Manual lead entry: a quick form for referrals, phone calls and
// walk-ins, laid out to work on a phone. Duplicate checks run when it is saved;
// possible duplicates then show in the Duplicates tab.
// A social source (Instagram, Facebook, TikTok, LinkedIn) asks for
// the person's handle too; `initialSource` presets the source ("New social
// lead" on Marketing › Influencers).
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
  const [budget, setBudget] = useState("");
  const [message, setMessage] = useState("");
  // The salespeople, for whoever sees every lead (a salesperson's
  // own lead is theirs).
  const [salespeopleIds, setSalespeopleIds] = useState<string[]>([]);
  const { actor } = usePermissions();
  const picksSalespeople = Boolean(actor && leadScope(actor) === "all");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!source) return setError("Choose a source.");
    if (!name.trim()) return setError("Enter the lead's name.");
    if (guests.trim() && !wholeNumber.test(guests.trim()))
      return setError("Guests must be a whole number.");
    setSaving(true);
    setError("");
    try {
      onCreated(
        await leadsApi.create({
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
          message,
          socialHandle: social ? socialHandle : "",
          ...(picksSalespeople && salespeopleIds.length ? { salespeopleIds } : {}),
        }),
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      onClose={onClose}
      title={<T id="lead-entry.new-lead-form.new-lead">New lead</T>}
      description={<T id="lead-entry.new-lead-form.log-a-lead-that-didn">{"Log a lead that didn't arrive on its own: a referral, phone call or walk-in."}</T>}
      onSubmit={() => submit()}
      error={error}
      saving={saving}
      saveLabel={<T id="lead-entry.new-lead-form.save-lead">Save lead</T>}
      cancelLabel={<T id="lead-entry.new-lead-form.cancel">Cancel</T>}
    >
      <div className="form-grid">
        <FormField label={<T id="lead-entry.new-lead-form.source">Source *</T>}>
          <Dropdown value={source} onChange={(e) => setSource(e.target.value)}>
            {sources.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </Dropdown>
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.name">Name *</T>}>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        {social && (
          <FormField label={<T id="lead-entry.new-lead-form.social-handle">Handle</T>}>
            <input
              maxLength={SOCIAL_HANDLE_MAX}
              placeholder={handlePlaceholder} data-copy-id="lead-entry.new-lead-form.social-handle.placeholder"
              value={socialHandle}
              onChange={(e) => setSocialHandle(e.target.value)}
            />
          </FormField>
        )}
        <FormField label={<T id="lead-entry.new-lead-form.phone">Phone</T>}>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.email">Email</T>}>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.event-date">Event date</T>}>
          <input
            type="date"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.guests">Guests</T>}>
          <input
            inputMode="numeric"
            value={guests}
            onChange={(e) => setGuests(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.event-type">Event type</T>}>
          <input
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.location">Location</T>}>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </FormField>
        <FormField label={<T id="lead-entry.new-lead-form.budget-text">Budget</T>}>
          <input
            maxLength={BUDGET_MAX}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </FormField>
      </div>
      {picksSalespeople && (
        <FormField label={<T id="lead-entry.new-lead-form.salespeople">Salespeople</T>}>
          <SalespeoplePicker value={salespeopleIds} onChange={setSalespeopleIds} />
        </FormField>
      )}
      <FormField label={<T id="lead-entry.new-lead-form.notes">Notes</T>}>
        <textarea
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </FormField>
    </FormDrawer>
  );
}
