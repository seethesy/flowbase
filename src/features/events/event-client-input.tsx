import { useState } from "react";
import type { Client } from "../../../shared/core-records";
import { T, useCopy } from "../../app/copy";
import { useDebounced } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { ErrorText } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { clientsApi } from "../../services/core";
import { typedOption, useTypedName } from "../common/typed-name";
import { QuickClient } from "./quick-client";

// The client and point of contact in the event page's Edit mode,
// as the New event form picks them: the Client box searches clients
// and their contacts on the server as you type, the chosen client stays
// selectable, and the Point of contact lists that client's contacts.
// A lead's and an event's page show each in its own box (`only`); the proposal
// page shows both together. With `typed` the box also takes the name of someone
// with no client record, which the record's lead keeps.
export function EventClientInput({
  clientId,
  pocContactId,
  onChange,
  only,
  label = "Client",
  adds = true,
  typed,
}: {
  clientId: string;
  pocContactId: string | null;
  onChange: (change: { clientId: string; pocContactId: string | null }) => void;
  only?: "client" | "contact";
  // The Client box's name.
  label?: string;
  // Whether New client is beside the box.
  adds?: boolean;
  typed?: { name: string; onType: (name: string) => void };
}) {
  const searchPlaceholder = useCopy("events.new-event.client.placeholder", "Search clients or contacts");
  const names = useTypedName();
  const term = useDebounced(names.text.trim());
  const clients = useResource(
    ["clients", "search", term],
    async () => (await clientsApi.list({ search: term || undefined })).rows,
    { reference: true, keepPrevious: true, enabled: only !== "contact" },
  );
  const listed = clients.data?.find((client) => client.id === clientId);
  const fetched = useResource(["clients", clientId], () => clientsApi.get(clientId), { enabled: Boolean(clientId && !listed) });
  // A client picked from a search, or made with + New client,
  // before the list or the fetch has it.
  const [picked, setPicked] = useState<Client | null>(null);
  const chosen = listed ?? (fetched.data?.id === clientId ? fetched.data : picked?.id === clientId ? picked : undefined);
  const options = [...(chosen && !listed ? [chosen] : []), ...(clients.data ?? [])];
  const clientBox = (
    <Dropdown aria-label={label} variant="field" searchable value={clientId} placeholder={searchPlaceholder}
      onQueryChange={names.search}
      options={[
        typed && !clientId && typed.name.trim()
          ? { value: "", label: typed.name, text: typed.name }
          : { value: "", label: <T id="events.event-detail.no-client">No client</T>, text: "No client" },
        ...options.map((client) => ({
          value: client.id,
          label: client.name,
          // A contact's name finds their client.
          text: [client.name, ...client.contacts.map((contact) => contact.name)].join(" · "),
        })),
        ...(typed ? typedOption(names.text, [...options.map((client) => client.name), typed.name]) : []),
      ]}
      onValueChange={(value) => {
        const name = names.typedIn(value);
        if (typed && name !== null) return typed.onType(name);
        setPicked(options.find((client) => client.id === value) ?? null);
        onChange({ clientId: value, pocContactId: null });
      }} />
  );
  const contactBox = (
    <Dropdown aria-label="Point of contact" variant="field" value={pocContactId ?? ""} onChange={(event) => onChange({ clientId, pocContactId: event.target.value || null })}>
      <option value="">No point of contact</option>
      {(chosen?.contacts ?? []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
    </Dropdown>
  );
  if (only === "contact") return contactBox;
  return (
    <span className="info-item-inputs client-inputs">
      {clientBox}
      {only !== "client" && contactBox}
      {adds && <QuickClient onCreated={(client) => { setPicked(client); onChange({ clientId: client.id, pocContactId: client.contacts[0]?.id ?? null }); }} />}
      <ErrorText message={clients.error ?? ""} />
    </span>
  );
}
