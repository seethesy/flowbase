import { Plus } from "lucide-react";
import { useState } from "react";
import type { Client, ClientInput } from "../../../shared/core-records";
import { T, useCopy } from "../../app/copy";
import { Allowed } from "../../app/permissions";
import { Button, ErrorText } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { ApiRequestError, clientsApi } from "../../services/core";
import "./quick-client.css";

// "Create client" on the event form and the event page (FLOW-370): a name,
// Person or Organization, and an email and phone for its Primary POC. The new
// client is chosen for the event. A possible duplicate asks once before adding.
// FLOW-693: `link` shows the opener as a small "+ New client" link (the New
// event form). FLOW-844: elsewhere it is a one-line "+ New client" outline
// button as tall as the client picker beside it (see quick-client.css).
export function QuickClient({ onCreated, link = false }: { onCreated: (client: Client) => void; link?: boolean }) {
  const namePlaceholder = useCopy("events.quick-client.name.placeholder", "Client name");
  const emailPlaceholder = useCopy("events.quick-client.email.placeholder", "Email");
  const phonePlaceholder = useCopy("events.quick-client.phone.placeholder", "Phone");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Client["kind"]>("person");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const reset = () => {
    setOpen(false);
    setName("");
    setKind("person");
    setEmail("");
    setPhone("");
    setDuplicate(false);
    setError("");
  };
  const save = async (allowDuplicate: boolean) => {
    if (!name.trim()) return setError("Name is required.");
    const input: ClientInput = {
      name: name.trim(),
      kind,
      contacts: [{
        name: name.trim(),
        role: "primary_poc",
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      }],
      allowDuplicate,
    };
    setSaving(true);
    setError("");
    try {
      const client = await clientsApi.create(input);
      onCreated(client);
      reset();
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
          <Plus size={16} aria-hidden="true" /><T id="events.quick-client.new-client">New client</T>
        </button> : <Button type="button" variant="outline" className="quick-client-button" onClick={() => setOpen(true)}>
          <Plus size={14} aria-hidden="true" /><T id="events.quick-client.new-client">New client</T>
        </Button>
      ) : (
        <div className="quick-client" role="group" aria-label="Create client">
          <input aria-label="Client name" value={name} onChange={(e) => setName(e.target.value)}
            placeholder={namePlaceholder} data-copy-id="events.quick-client.name.placeholder" />
          <Dropdown aria-label="Client type" value={kind} onChange={(e) => setKind(e.target.value as Client["kind"])}>
            <option value="person">Person</option>
            <option value="organization">Organization</option>
          </Dropdown>
          <input aria-label="Client email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder={emailPlaceholder} data-copy-id="events.quick-client.email.placeholder" />
          <input aria-label="Client phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
            placeholder={phonePlaceholder} data-copy-id="events.quick-client.phone.placeholder" />
          {duplicate && (
            <p role="alert" className="error-message">
              <T id="events.quick-client.possible-duplicate">A client with this name or contact may already exist.</T>
            </p>
          )}
          <ErrorText message={error} />
          <span className="quick-client-actions">
            <Button type="button" disabled={saving} onClick={() => void save(duplicate)}>
              {duplicate ? <T id="events.quick-client.add-anyway">Add anyway</T> : <T id="events.quick-client.add-client">Add client</T>}
            </Button>
            <Button type="button" variant="outline" onClick={reset}>
              <T id="events.quick-client.cancel">Cancel</T>
            </Button>
          </span>
        </div>
      )}
    </Allowed>
  );
}
