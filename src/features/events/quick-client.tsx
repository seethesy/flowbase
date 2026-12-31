import { Check, Plus } from "lucide-react";
import { useId, useState } from "react";
import type { Client, ClientInput } from "../../../shared/core-records";
import { T } from "../../app/copy";
import { Allowed } from "../../app/permissions";
import { AddField, Button, ErrorText, finishCreate } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { ApiRequestError, clientsApi } from "../../services/core";
import "./quick-client.css";

// "Create client" on the event form and the event page: a name (the
// one required field, its message under it when Add client is pressed without
// it), Organization or Person (Organization first, as on New client), and an
// email and phone for its Primary POC, each with a visible label. A Person is
// their own Primary POC. An Organization's Primary POC is the Contact name
// typed for it: without one it gets no contact, and an email or phone with no
// contact name asks for the name under Contact name. The new client is chosen
// for the event. A possible duplicate asks once before adding.
// `link` shows the opener as a small "+ New client" link (the New
// event form). Elsewhere it is a one-line "+ New client" outline
// button as tall as the client picker beside it (see quick-client.css).
export function QuickClient({ onCreated, link = false }: { onCreated: (client: Client) => void; link?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Client["kind"]>("organization");
  // Set by Add client with no name; cleared once a name is typed.
  const [nameMissing, setNameMissing] = useState(false);
  const [contactName, setContactName] = useState("");
  // Set by Add client with an Organization's email or phone and no contact
  // name; shown while that is still so.
  const [contactTried, setContactTried] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState("");
  const reset = () => {
    setAdded(false);
    setOpen(false);
    setName("");
    setKind("organization");
    setNameMissing(false);
    setContactName("");
    setContactTried(false);
    setEmail("");
    setPhone("");
    setDuplicate(false);
    setError("");
  };
  const contactMissing = kind === "organization" && !contactName.trim() && Boolean(email.trim() || phone.trim());
  const showContactMissing = contactTried && contactMissing;
  const save = async (allowDuplicate: boolean) => {
    if (!name.trim()) {
      setNameMissing(true);
      return document.getElementById(`${id}-name`)?.focus();
    }
    if (contactMissing) {
      setContactTried(true);
      return document.getElementById(`${id}-contact`)?.focus();
    }
    const pocName = kind === "person" ? name.trim() : contactName.trim();
    const input: ClientInput = {
      name: name.trim(),
      kind,
      contacts: pocName ? [{
        name: pocName,
        role: "primary_poc",
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      }] : [],
      allowDuplicate,
    };
    setSaving(true);
    setError("");
    try {
      const client = await clientsApi.create(input);
      // The check on Add client, then the client is chosen and its bubble
      // glows; no toast, since the person is still filling in the event.
      finishCreate({ lead: null, id: client.id, quiet: true, done: () => { onCreated(client); reset(); } }, setAdded);
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "POSSIBLE_DUPLICATE") setDuplicate(true);
      else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Allowed action="clients.write">
      {!open ? (
        link ? <button type="button" className="link-button quick-client-link" onClick={() => setOpen(true)}>
          <Plus size={16} aria-hidden="true" /><T id="events.quick-client.new-client">New Client</T>
        </button> : <Button type="button" variant="outline" className="quick-client-button" onClick={() => setOpen(true)}>
          <Plus size={14} aria-hidden="true" /><T id="events.quick-client.new-client">New Client</T>
        </Button>
      ) : (
        <div className="quick-client" role="group" aria-label="Create Client">
          <AddField label={<T id="events.quick-client.name">Client Name</T>} htmlFor={`${id}-name`} required
            error={nameMissing && !name.trim() ? <T id="events.quick-client.name-missing">Give the client a name.</T> : undefined}
            errorId={`${id}-name-error`}>
            <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} aria-required="true"
              aria-invalid={(nameMissing && !name.trim()) || undefined}
              aria-describedby={nameMissing && !name.trim() ? `${id}-name-error` : undefined} />
          </AddField>
          <AddField label={<T id="events.quick-client.type">Type</T>} htmlFor={`${id}-type`}>
            <Dropdown id={`${id}-type`} aria-label="Client Type" value={kind} onChange={(e) => setKind(e.target.value as Client["kind"])}>
              <option value="organization">Organization</option>
              <option value="person">Person</option>
            </Dropdown>
          </AddField>
          {kind === "organization" && <AddField label={<T id="events.quick-client.contact-name">Contact Name</T>} htmlFor={`${id}-contact`}
            error={showContactMissing ? <T id="events.quick-client.contact-missing">Add the contact's name for this email or phone.</T> : undefined}
            errorId={`${id}-contact-error`}>
            <input id={`${id}-contact`} aria-label="Contact Name" value={contactName} onChange={(e) => setContactName(e.target.value)}
              aria-invalid={showContactMissing || undefined}
              aria-describedby={showContactMissing ? `${id}-contact-error` : undefined} />
          </AddField>}
          <AddField label={<T id="events.quick-client.email">Email</T>} htmlFor={`${id}-email`}>
            <input id={`${id}-email`} aria-label="Client Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </AddField>
          <AddField label={<T id="events.quick-client.phone">Phone</T>} htmlFor={`${id}-phone`}>
            <input id={`${id}-phone`} aria-label="Client Phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </AddField>
          {duplicate && (
            <p role="alert" className="error-message">
              <T id="events.quick-client.possible-duplicate">A client with this name or contact may already exist.</T>
            </p>
          )}
          <ErrorText message={error} />
          <span className="quick-client-actions">
            <Button type="button" disabled={saving && !added} aria-disabled={added || undefined} className={added ? "btn-added" : undefined}
              onClick={() => { if (!added) void save(duplicate); }}>
              {added ? <><Check size={16} strokeWidth={3} className="btn-added__check" /><T id="shared.form-drawer.added">Added</T></>
                : duplicate ? <T id="events.quick-client.add-anyway">Add Anyway</T> : <T id="events.quick-client.add-client">Add Client</T>}
            </Button>
            <Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={reset} disabled={added}>
              <T id="events.quick-client.cancel">Cancel</T>
            </Button>
          </span>
        </div>
      )}
    </Allowed>
  );
}
