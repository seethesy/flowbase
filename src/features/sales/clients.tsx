import { fieldAvailable } from "../../../shared/field-availability";
import { EmailText, RecordLoadError, RecordBubble } from "../../components/shared";
import { TrailBackLink } from "../../app/navigation-trail";
import { useDeletable } from "../../app/live-edit/deletable";
import { formatPhone } from "../../../shared/phone";
import { Dropdown } from "../../components/ui/Dropdown";
import { Allowed, usePermissions } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard, useShownFields } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Plus, TriangleAlert } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  contactRoleLabels,
  contactRoleSchema,
  clientNameFor,
  personPoc,
  type Client,
  type ClientInput,
  type Contact,
  type ContactInput,
} from "../../../shared/core-records";
import {
  allPages,
  ApiRequestError,
  clientsApi,
  eventsApi,
} from "../../services/core";
import { useResource } from "../../app/useResource";
import { useOpenFor } from "../../app/useOpenFor";
import { useFilterSet } from "../../components/filter-row";
import { useDebounced, usePagedList } from "../../app/paging";
import {
  PageHeader,
  Button,
  SearchInput,
  FilterBar,
  DataTable,
  EditableCell,
  Section,
  ConfirmationDialog,
  EmptyState,
  FormField,
  LoadingSkeleton,
  ErrorText,
  FormDrawer,
  InfoItem,
} from "../../components/shared";
import { CardEditActions, useRecordEdit } from "../../components/shared/record-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { communicationsApi } from "../../services/communications";
import { communicationKindLabels } from "../../../shared/communications";
import { formatBusinessDate } from "../../../shared/time";
import { EventTable } from "../events/event-list";
import { Attachments } from "../common/attachments";
import { CommunicationLog } from "../common/communications";
import { StaleReload, isStale } from "../../components/stale-reload";
import "./clients.css";

import { initials, hidden } from "../../components/record-display";
import { RoundCheck } from "../../components/ui/round-check";
import { useTableWhere } from "../../components/table-filters";
import { T, useCopy, LabelT } from "../../app/copy";
import { clientScope } from "../../../shared/policy";
import { SalespeopleNames, SalespeoplePicker, salespeopleText } from "../events/event-salesperson";

// FLOW-811: a client's salespeople (the first is the lead one) as ids.
const salespersonIds = (client: Client) => (client.salespeople ?? []).map((person) => person.id);

const primaryContact = (client: Client) =>
  client.contacts.find((contact) => contact.role === "primary_poc") ??
  client.contacts[0];

// One field of a client saved from a table or the Account info card: the rest is
// read back first so the save never undoes someone else's change.
type ClientChange = { name?: string; kind?: Client["kind"]; tags?: string[]; notes?: string;
  salespeopleIds?: string[]; contactName?: string; contactEmail?: string; contactPhone?: string };
async function saveClientChange(client: Client, change: ClientChange): Promise<Client> {
  const current = await clientsApi.get(client.id);
  return clientsApi.update(client.id, {
    name: change.name ?? current.name, kind: change.kind ?? current.kind,
    // Omitted keeps the saved salespeople.
    ...(change.salespeopleIds && { salespeopleIds: change.salespeopleIds }),
    notes: change.notes ?? current.notes, tags: change.tags ?? current.tags,
    contacts: current.contacts.map((contact) => ({ id: contact.id,
      name: contact.id === primaryContact(current)?.id ? change.contactName ?? contact.name : contact.name,
      role: contact.role, notes: contact.notes,
      ...(contact.email !== null && { email: change.contactEmail !== undefined && contact.id === primaryContact(current)?.id ? change.contactEmail : contact.email }),
      ...(contact.phone !== null && { phone: change.contactPhone !== undefined && contact.id === primaryContact(current)?.id ? change.contactPhone : contact.phone }) })),
    updatedAt: current.updatedAt,
  });
}

const splitTags = (value: string) => value.split(",").map((tag) => tag.trim()).filter(Boolean);

// The client page's Account info card (FLOW-372): every field edits in place.
// A Person client's name is its Primary POC's (FLOW-352), so editing it renames
// that contact. Only managers change the Salespeople (FLOW-811: several, the
// first the lead one), to active people whose role may be a salesperson.
function AccountInfo({ client, onSaved, edit }: { client: Client; onSaved: (client: Client) => void; edit?: ClientEdit | null }) {
  const { actor, can } = usePermissions();
  const writable = can("clients.write");
  const reassigns = writable && actor !== null && clientScope(actor) === "all";
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState("");
  const save = (change: (value: string) => ClientChange) => async (_row: Client, value: string) =>
    onSaved(await saveClientChange(client, change(value)));
  const field = (label: ReactNode, value: ReactNode, editor: ReactNode | false) => (
    <div>
      <small className="field-label">{label}</small>
      <strong className="field-value">{editor || value}</strong>
    </div>
  );
  // Edit mode (FLOW-413): each field is its input where the value was; one
  // Save in the heading saves them with the contacts.
  if (edit) {
    const { draft, inputs } = edit;
    return (
      <>
        <div className="info-grid account-info">
          <InfoItem label={<T id="clients.client-detail.name">Name</T>} editing input={inputs.name ?? undefined}>
            {clientNameFor(draft) || "—"}
          </InfoItem>
          <InfoItem label={<T id="clients.client-detail.type">Type</T>} editing input={inputs.kind ?? undefined}>
            {client.kind === "person" ? <T id="clients.client-detail.person">Person</T> : <T id="clients.client-detail.organization">Organization</T>}
          </InfoItem>
          <InfoItem label={<T id="clients.client-detail.salespeople">Salespeople</T>} editing input={inputs.salespeople ?? undefined}>
            <SalespeopleNames people={client.salespeople} empty={<T id="clients.client-detail.none">None</T>} />
          </InfoItem>
          <InfoItem label={<T id="clients.client-detail.tags">Tags</T>} editing input={inputs.tags ?? undefined}>
            {client.tags.join(", ") || <T id="clients.client-detail.none">None</T>}
          </InfoItem>
          <InfoItem label={<T id="clients.client-detail.contacts">Contacts</T>} editing>{draft.contacts.length}</InfoItem>
        </div>
        <InfoItem wide label={<T id="clients.client-detail.notes">Notes</T>} editing input={inputs.notes ?? undefined}>
          {client.notes || <T id="clients.client-detail.no-notes-yet">No notes yet.</T>}
        </InfoItem>
      </>
    );
  }
  return (
    <>
      <div className="info-grid account-info">
        {field(<T id="clients.client-detail.name">Name</T>, client.name, writable && (
          <EditableCell label="Name" row={client} edit="text" value={client.name}
            save={save((value) => (client.kind === "person" ? { contactName: value } : { name: value }))} />
        ))}
        {fieldAvailable("clients", "kind") && field(<T id="clients.client-detail.type">Type</T>,
          client.kind === "person" ? <T id="clients.client-detail.person">Person</T> : <T id="clients.client-detail.organization">Organization</T>,
          writable && (
            <EditableCell label="Type" row={client} edit="select" value={client.kind}
              options={[{ value: "person", label: "Person" }, { value: "organization", label: "Organization" }]}
              save={save((value) => ({ kind: value === "person" ? "person" : "organization" }))} />
          ))}
        {/* FLOW-811: the client's salespeople as bubbles; a manager changes
            them with the events' Salespeople picker, each change saved at once. */}
        {fieldAvailable("clients", "assignedSalespersonId") && field(<T id="clients.client-detail.salespeople">Salespeople</T>,
          <SalespeopleNames people={client.salespeople} empty={<T id="clients.client-detail.none">None</T>} />, reassigns && (
          <>
            <SalespeoplePicker value={salespersonIds(client)} disabled={assigning}
              onChange={(ids) => {
                setAssigning(true); setAssignError("");
                void saveClientChange(client, { salespeopleIds: ids }).then(onSaved, (cause: Error) => setAssignError(cause.message))
                  .finally(() => setAssigning(false));
              }} />
            <ErrorText message={assignError} />
          </>
        ))}
        {field(<T id="clients.client-detail.tags">Tags</T>, client.tags.join(", ") || <T id="clients.client-detail.none">None</T>, writable && (
          <EditableCell label="Tags" row={client} edit="text" value={client.tags.join(", ")}
            save={save((value) => ({ tags: splitTags(value) }))} />
        ))}
        {field(<T id="clients.client-detail.contacts">Contacts</T>, client.contacts.length, false)}
      </div>
      {/* Settings › Fields (FLOW-387) can make Notes unavailable for Clients. */}
      {fieldAvailable("clients", "notes") && <>
      <h3 className="form-subheading"><T id="clients.client-detail.notes">Notes</T></h3>
      {writable ? (
        <EditableCell label="Notes" row={client} edit="text" value={client.notes}
          displayText={client.notes || <T id="clients.client-detail.no-notes-yet">No notes yet.</T>}
          save={save((value) => ({ notes: value }))} />
      ) : (
        <p>{client.notes || <T id="clients.client-detail.no-notes-yet">No notes yet.</T>}</p>
      )}
      </>}
    </>
  );
}

// Real client records (FLOW-53), replacing the prototype's mock clients.
export function ClientList() {
  const { can } = usePermissions();
  const searchClientsOrContactsPlaceholder = useCopy("clients.client-list.search-clients-or-contacts.placeholder", "Search clients or contacts…");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""], archived: [archived, setArchived, false] });
  const [create, setCreate] = useState(false);
  // The API searches client and contact names across every client (FLOW-179).
  const term = useDebounced(search.trim());
  // Layout-added filters run on the server so paging stays right (FLOW-391).
  const tableWhere = useTableWhere("clients.client-list");
  const clients = usePagedList(
    ["clients", "list", archived, term, tableWhere],
    (cursor) =>
      clientsApi.list({ archived, search: term || undefined, tableWhere }, cursor),
  );
  const deletable = useDeletable("client", () => clients.reload());
  const data = clients.data ?? [];
  const editClient = async (client: Client, change: ClientChange) => {
    await saveClientChange(client, change);
    clients.reload();
  };
  const columns: ColumnDef<Client, unknown>[] = [
    {
      accessorKey: "name",
      header: "Client",
      // FLOW-369: with no Open column the name opens the client; a Person
      // client's name is its Primary POC's (FLOW-352), edited on the client page.
      cell: (c) => (
        <span className="company-cell">
          <span className="company-avatar">
            {initials(c.row.original.name)}
          </span>
          <strong>{c.getValue() as string}</strong>
          {c.row.original.possibleDuplicateOf && (
            <span className="badge warning"><T id="clients.client-list.possible-duplicate">Possible duplicate</T></span>
          )}
        </span>
      ),
    },
    {
      id: "kind",
      header: "Type",
      accessorFn: (client) =>
        client.kind === "person" ? "Person" : "Organization",
      meta: { field: { source: "clients", key: "kind" }, edit: "select", canEdit: () => can("clients.write"), editValue: (row) => row.kind,
        editOptions: [{ value: "person", label: "Person" }, { value: "organization", label: "Organization" }],
        onEdit: (row, value) => editClient(row, { kind: value === "person" ? "person" : "organization" }) },
      cell: ({ row }) =>
        row.original.kind === "person" ? <T id="clients.client-list.person">Person</T> : <T id="clients.client-list.organization">Organization</T>,
    },
    {
      id: "contact",
      header: "Primary contact",
      accessorFn: (client) => primaryContact(client)?.name ?? "—",
      meta: { edit: "text", canEdit: (row) => can("clients.write") && Boolean(primaryContact(row)),
        onEdit: (row, value) => editClient(row, { contactName: value }) },
    },
    {
      id: "email",
      header: "Email",
      accessorFn: (client) => {
        const contact = primaryContact(client);
        return contact ? hidden(contact.email) : "—";
      },
      meta: {
        fieldGroup: "client_contact",
        csv: (client) => primaryContact(client)?.email ?? "",
        editValue: (row) => primaryContact(row)?.email ?? "",
        edit: "text", canEdit: (row) => can("clients.write") && primaryContact(row)?.email != null,
        onEdit: (row, value) => editClient(row, { contactEmail: value }),
      },
    },
    {
      id: "phone",
      header: "Phone",
      accessorFn: (client) => {
        const contact = primaryContact(client);
        return contact ? contact.phone === null ? hidden(contact.phone) : formatPhone(contact.phone) || "—" : "—";
      },
      meta: {
        fieldGroup: "client_contact",
        csv: (client) => primaryContact(client)?.phone ?? "",
        editDisplay: (client) => formatPhone(primaryContact(client)?.phone) || "—",
        editValue: (row) => primaryContact(row)?.phone ?? "",
        edit: "text", canEdit: (row) => can("clients.write") && primaryContact(row)?.phone != null,
        onEdit: (row, value) => editClient(row, { contactPhone: value }),
      },
    },
    // FLOW-811: every salesperson, two by name and then +N.
    {
      id: "salespeople",
      header: "Salespeople",
      accessorFn: (client) => salespeopleText(client.salespeople),
      cell: ({ row }) => <SalespeopleNames people={row.original.salespeople} oneLine empty="—" />,
    },
    {
      id: "tags",
      header: "Tags",
      accessorFn: (client) => client.tags.join(", "),
      meta: { edit: "text", canEdit: () => can("clients.write"),
        onEdit: (row, value) => editClient(row, { tags: value.split(",").map((tag) => tag.trim()).filter(Boolean) }) },
    },
  ];
  return (
    <>
      <PageHeader pageKey="clients.list"
        title={<T id="clients.client-list.clients">Clients</T>}
        subtitle={<T id="clients.client-list.good-relationships-start-with-the">Good relationships start with the little details.</T>}
        eyebrow={<T id="clients.client-list.clients">Clients</T>}
      >
        <Allowed action="clients.write">
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="clients.client-list.new-client">New client</T>
          </Button>
        </Allowed>
      </PageHeader>
      <PageGrid pageKey="clients.list">
        <Block id="list" name="List" h={24}>
          <FilterBar table="clients.client-list" state={filters}>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={searchClientsOrContactsPlaceholder} copyId="clients.client-list.search-clients-or-contacts.placeholder"
            />
            <label className="checkbox-filter">
              <RoundCheck
                checked={archived}
                onChange={(e) => setArchived(e.target.checked)}
              />
              <T id="clients.client-list.show-archived">Show archived</T>
            </label>
            <span className="result-count">
              {clients.hasMore ? <T id="clients.client-list.clients-2" values={{ dataCount: data.length }}>{"{dataCount}+ clients"}</T> : <T id="clients.client-list.clients-3" values={{ dataCount: data.length }}>{"{dataCount} clients"}</T>}
            </span>
          </FilterBar>
          {clients.error ? (
            <ErrorText message={clients.error} />
          ) : clients.loading && !clients.data ? (
            <LoadingSkeleton />
          ) : (
          <DataTable search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="clients.client-list"
            data={data}
            columns={columns}
            onRow={(client) => navigate(`/clients/${client.id}`)}
            label={<T id="clients.client-list.clients-4">clients</T>}
            exportName="clients"
            exportAll={clients.loadAll}
            paging={clients}
          />
          )}
        </Block>
      </PageGrid>
      {create && (
        <ClientForm
          onClose={() => setCreate(false)}
          onSaved={(client) => navigate(`/clients/${client.id}`)}
        />
      )}
    </>
  );
}

type ContactDraft = ContactInput & { key: string; hiddenDetails: boolean };
const draftOf = (contact: Contact, index: number): ContactDraft => ({
  key: contact.id ?? String(index),
  id: contact.id,
  name: contact.name,
  role: contact.role,
  // Hidden details stay undefined so the API keeps what it has.
  email: contact.email ?? undefined,
  phone: contact.phone ?? undefined,
  notes: contact.notes,
  hiddenDetails: contact.email === null,
});

type ClientFormProps = {
  client?: Client;
  onClose: () => void;
  onSaved: (client: Client) => void;
};

// Edits reload the current version when the save was made from a stale copy
// (FLOW-186).
export function ClientForm(props: ClientFormProps) {
  return (
    <StaleReload
      record={props.client}
      load={(id) => clientsApi.get(id)}
      what="client"
    >
      {({ record, conflict, onStale }) => (
        <ClientFormFields
          key={record?.updatedAt ?? "new"}
          {...props}
          client={record}
          conflict={conflict}
          onStale={onStale}
        />
      )}
    </StaleReload>
  );
}

function ClientFormFields({
  client,
  onClose,
  onSaved,
  conflict,
  onStale,
}: ClientFormProps & { conflict: string; onStale: () => Promise<void> }) {
  const shownFacts = useShownFields("clients.detail", "client-facts");
  const shows = (field: string) => !client || shownFacts(field);
  const [name, setName] = useState(client?.name ?? "");
  const [kind, setKind] = useState<Client["kind"]>(
    client?.kind ?? "organization",
  );
  const [tags, setTags] = useState(client?.tags.join(", ") ?? "");
  const [notes, setNotes] = useState(client?.notes ?? "");
  // FLOW-811: a manager picks a new client's salespeople; someone who sees only
  // their own clients is the new client's salesperson.
  const { actor } = usePermissions();
  const picksSalespeople = !client && actor !== null && clientScope(actor) === "all";
  const [salespeopleIds, setSalespeopleIds] = useState<string[]>([]);
  const [contacts, setContacts] = useState<ContactDraft[]>(
    client?.contacts.map(draftOf) ?? [
      {
        key: "new-0",
        name: "",
        role: "primary_poc",
        email: "",
        phone: "",
        hiddenDetails: false,
      },
    ],
  );
  const [error, setError] = useState("");
  const [duplicates, setDuplicates] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [saving, setSaving] = useState(false);
  // A Person client is named for its Primary POC (FLOW-352), so its name isn't
  // entered separately; switching to Organization keeps that name, now editable.
  const person = kind === "person";
  const changeKind = (next: Client["kind"]) => {
    if (person && next === "organization") setName(clientNameFor({ name, kind, contacts }));
    setKind(next);
  };
  const save = async (allowDuplicate: boolean) => {
    if (person && !personPoc(contacts)) return setError("A Person client needs a Primary POC contact.");
    if (!person && !name.trim()) return setError("Name is required.");
    if (contacts.some((contact) => !contact.name.trim()))
      return setError("Every contact needs a name.");
    const input: ClientInput = {
      name: clientNameFor({ name, kind, contacts }),
      kind,
      notes,
      tags: tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      contacts: contacts.map((contact) => ({
        id: contact.id,
        name: contact.name,
        role: contact.role,
        email: contact.email,
        phone: contact.phone,
        notes: contact.notes,
      })),
      allowDuplicate,
      ...(picksSalespeople && { salespeopleIds }),
    };
    setSaving(true);
    setError("");
    try {
      onSaved(
        client
          ? await clientsApi.update(client.id, {
              ...input,
              updatedAt: client.updatedAt,
            })
          : await clientsApi.create(input),
      );
      onClose();
    } catch (e) {
      if (client && isStale(e)) {
        await onStale();
        return;
      }
      if (e instanceof ApiRequestError && e.code === "POSSIBLE_DUPLICATE")
        setDuplicates(e.duplicates);
      else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      onClose={onClose}
      title={client ? <T id="clients.client-form-fields.edit-client">Edit client</T> : <T id="clients.client-form-fields.new-client">New client</T>}
      onSubmit={() => save(false)}
      before={<ErrorText message={conflict} />}
      error={error}
      saving={saving}
      saveLabel={<T id="clients.client-form-fields.save-client">Save client</T>}
      cancelLabel={<T id="clients.client-form-fields.cancel">Cancel</T>}
    >
      {duplicates.length > 0 && (
        <div role="alert" className="error-message">
          <p>
            <TriangleAlert size={14} /><T id="clients.client-form-fields.a-client-with-this-email">{" A client with this email or phone already exists:"}</T>
          </p>
          <ul>
            {duplicates.map((duplicate) => (
              <li key={duplicate.id}>
                <RecordBubble kind="client" id={duplicate.id} onClick={onClose}>
                  {duplicate.name}
                </RecordBubble>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void save(true)}
          >
            <T id="clients.client-form-fields.create-anyway">Create anyway</T>
          </Button>
        </div>
      )}
      {person ? (
        <p className="muted"><T id="clients.client-form-fields.person-named-for-poc">A Person client is named for its Primary POC contact.</T></p>
      ) : (
        <FormField label={<T id="clients.client-form-fields.name">Name *</T>}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </FormField>
      )}
      <div className="form-grid">
        <FormField label={<T id="clients.client-form-fields.type">Type</T>}>
          <Dropdown
            value={kind}
            onChange={(e) => changeKind(e.target.value as Client["kind"])}
          >
            <option value="organization">Organization</option>
            <option value="person">Person</option>
          </Dropdown>
        </FormField>
        <FormField label={<T id="clients.client-form-fields.tags">Tags</T>} hint={<T id="clients.client-form-fields.separate-tags-with-commas">Separate tags with commas.</T>}>
          <input value={tags} onChange={(e) => setTags(e.target.value)} />
        </FormField>
      </div>
      {picksSalespeople && (
        <FormField label={<T id="clients.client-form-fields.salespeople">Salespeople</T>}>
          <SalespeoplePicker value={salespeopleIds} onChange={setSalespeopleIds} />
        </FormField>
      )}
      {shows("notes") && (<FormField label={<T id="clients.client-form-fields.notes">Notes</T>}>
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </FormField>
      )}
      <h3 className="form-subheading"><T id="clients.client-form-fields.contacts">Contacts</T></h3>
      <ContactRows contacts={contacts} setContacts={setContacts} />
    </FormDrawer>
  );
}

// The client page's Edit mode (FLOW-413): the record's fields and contacts.
type ClientDraft = {
  name: string;
  kind: Client["kind"];
  salespeopleIds: string[];
  tags: string;
  notes: string;
  contacts: ContactDraft[];
};
type ClientEdit = { draft: ClientDraft; inputs: Partial<Record<string, ReactNode | null>> };
const clientDraftOf = (client: Client): ClientDraft => ({
  name: client.name,
  kind: client.kind,
  salespeopleIds: salespersonIds(client),
  tags: client.tags.join(", "),
  notes: client.notes,
  contacts: client.contacts.map(draftOf),
});
const clientDraftProblem = (draft: ClientDraft) => {
  if (draft.kind === "person" && !personPoc(draft.contacts)) return "A Person client needs a Primary POC contact.";
  if (draft.kind !== "person" && !draft.name.trim()) return "Name is required.";
  if (draft.contacts.some((contact) => !contact.name.trim())) return "Every contact needs a name.";
  return null;
};
// One request through the client's update API, from the version the page loaded.
const saveClientDraft = (client: Client, draft: ClientDraft) =>
  clientsApi.update(client.id, {
    name: clientNameFor(draft),
    kind: draft.kind,
    salespeopleIds: draft.salespeopleIds,
    notes: draft.notes,
    tags: splitTags(draft.tags),
    contacts: draft.contacts.map((contact) => ({
      id: contact.id,
      name: contact.name,
      role: contact.role,
      email: contact.email,
      phone: contact.phone,
      notes: contact.notes,
    })),
    allowDuplicate: true,
    updatedAt: client.updatedAt,
  });

// A client's contacts as inputs: the create drawer and the page's Edit mode
// (FLOW-413).
function ContactRows({ contacts, setContacts }: { contacts: ContactDraft[]; setContacts: (change: (current: ContactDraft[]) => ContactDraft[]) => void }) {
  const update = (key: string, patch: Partial<ContactDraft>) =>
    setContacts((current) =>
      current.map((contact) =>
        contact.key === key ? { ...contact, ...patch } : contact,
      ),
    );
  return (
    <>
        {contacts.map((contact, index) => (
          <fieldset
            className="form-group"
            key={contact.key}
            aria-label={`Contact ${index + 1}`}
          >
            <div className="form-grid">
              <FormField label={<T id="clients.client-form-fields.contact-name">Contact name *</T>}>
                <input
                  value={contact.name}
                  onChange={(e) => update(contact.key, { name: e.target.value })}
                />
              </FormField>
              <FormField label={<T id="clients.client-form-fields.role">Role</T>}>
                <Dropdown
                  value={contact.role}
                  onChange={(e) =>
                    update(contact.key, {
                      role: contactRoleSchema.parse(e.target.value),
                    })
                  }
                >
                  {contactRoleSchema.options.map((role) => (
                    <option key={role} value={role}>
                      {contactRoleLabels[role]}
                    </option>
                  ))}
                </Dropdown>
              </FormField>
              {contact.hiddenDetails ? (
                <p className="muted">
                  <T id="clients.client-form-fields.email-and-phone-are-visible">Your role can't see email and phone.</T>
                </p>
              ) : (
                <>
                  <FormField label={<T id="clients.client-form-fields.email">Email</T>}>
                    <input
                      type="email"
                      value={contact.email ?? ""}
                      onChange={(e) =>
                        update(contact.key, { email: e.target.value })
                      }
                    />
                  </FormField>
                  <FormField label={<T id="clients.client-form-fields.phone">Phone</T>}>
                    <input
                      value={contact.phone ?? ""}
                      onChange={(e) =>
                        update(contact.key, { phone: e.target.value })
                      }
                    />
                  </FormField>
                </>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setContacts((current) =>
                  current.filter((other) => other.key !== contact.key),
                )
              }
            >
              <T id="clients.client-form-fields.remove-contact">Remove contact</T>
            </Button>
          </fieldset>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setContacts((current) => [
              ...current,
              {
                key: `new-${Date.now()}`,
                name: "",
                role: "billing",
                email: "",
                phone: "",
                hiddenDetails: false,
              },
            ])
          }
        >
          <Plus size={14} /><T id="clients.client-form-fields.add-contact">{" Add contact"}</T>
        </Button>
    </>
  );
}

export function ClientDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const client = useResource(
    ["clients", id],
    () => clientsApi.get(id),
  );
  const events = useResource(
    ["events", { clientId: id }, "all"],
    () => allPages((cursor) => eventsApi.list({ clientId: id }, cursor)),
  );
  // FLOW-607: the glance's Last contact, the newest communication.
  const lastContact = useResource(["communications", "clientId", id, "last"], async () => (await communicationsApi.list({ clientId: id })).rows[0] ?? null);
  const [archive, setArchive] = useOpenFor(id);
  const { actor, can } = usePermissions();
  const edit = useRecordEdit({
    record: client.data,
    draftOf: clientDraftOf,
    save: saveClientDraft,
    load: clientsApi.get,
    onSaved: client.replace,
    what: "client",
  });
  // FLOW-717: a 403 is the no-access page; other errors keep the error line.
  if (client.error)
    return <RecordLoadError load={client} backTo="/sales/network"
      title={<T id="clients.client-detail.no-access">You can't open this client</T>}
      trail={<TrailBackLink to="/sales/network"><T id="clients.client-detail.all-clients">← All clients</T></TrailBackLink>} />;
  const c = client.data;
  if (!c) return <LoadingSkeleton />;
  const { draft, set } = edit;
  const reassigns = can("clients.write") && actor !== null && clientScope(actor) === "all";
  // FLOW-811: the Salespeople picker, for the list and the older lead field.
  const salespeoplePicker = reassigns && draft
    ? <SalespeoplePicker value={draft.salespeopleIds} onChange={(ids) => set("salespeopleIds", ids)} />
    : null;
  // Each field's input; a Person client's name is its Primary POC's, edited
  // in Contacts. Created is calculated.
  const inputs: Partial<Record<string, ReactNode | null>> = draft
    ? {
        name: draft.kind === "person" ? null : <input aria-label="Name" value={draft.name} onChange={(event) => set("name", event.target.value)} />,
        kind: (
          <Dropdown aria-label="Type" variant="field" value={draft.kind}
            options={[{ value: "organization", label: "Organization" }, { value: "person", label: "Person" }]}
            onValueChange={(next) => {
              const kind = next === "person" ? "person" : "organization";
              // Leaving Person keeps the POC's name as the client's name.
              if (draft.kind === "person" && kind === "organization") set("name", clientNameFor(draft));
              set("kind", kind);
            }} />
        ),
        salespeople: salespeoplePicker,
        assignedSalespersonId: salespeoplePicker,
        tags: <input aria-label="Tags" value={draft.tags} onChange={(event) => set("tags", event.target.value)} />,
        notes: <textarea aria-label="Notes" rows={3} value={draft.notes} onChange={(event) => set("notes", event.target.value)} />,
        createdAt: null,
      }
    : {};
  // FLOW-607: card edit. Client facts' Edit turns only that card's field
  // boxes into inputs; Contacts' Edit only the contact rows. One draft, saved
  // through the client's own update.
  const editor = draft ? recordFieldEditor({ source: "clients", inputs }) : null;
  const cardActions = (card: string) => (
    <Allowed action="clients.write">
      <CardEditActions edit={edit} card={card} onSave={() => void edit.submit(clientDraftProblem)} />
    </Allowed>
  );
  const row = c as unknown as Record<string, unknown>;
  return (
    <>
      <TrailBackLink to="/sales/network">
        <T id="clients.client-detail.all-clients">← All clients</T>
      </TrailBackLink>
      <div className="record-heading record-page-heading">
      <PageHeader pageKey="clients.detail" title={c.name}
        titleAside={c.archivedAt && <span className="badge error"><T id="clients.client-detail.archived">Archived</T></span>}>
        {/* The record header rule: Archive (Restore once archived) under More. */}
        <RecordHeaderActions more={[
          !edit.editing && can("clients.write") && (c.archivedAt
            ? { id: "restore", kind: "restore", text: "Restore", label: <T id="clients.client-detail.restore">Restore</T>,
                onSelect: async () => client.replace(await clientsApi.setArchived(c.id, false)) }
            : { id: "archive", kind: "destructive", text: "Archive", label: <T id="clients.client-detail.archive">Archive</T>,
                onSelect: () => setArchive(true) }),
        ]} />
      </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      {c.possibleDuplicateOf && (
        <p role="note" className="demo-callout">
          <T id="clients.client-detail.possible-duplicate-of">{"Possible duplicate of "}</T>
          <RecordBubble kind="client" id={c.possibleDuplicateOf.id}>
            {c.possibleDuplicateOf.name}
          </RecordBubble>
          <T id="clients.client-detail.created-by-a-salesperson-who">{", created by a salesperson who can't see that client."}</T>
        </p>
      )}
      {/* FLOW-372: one overview page of cards, no tabs and no proposal tracker.
          FLOW-607: Option A, the glance above a wide column and a rail.
          FLOW-749: Events full width under the glance, so its dates aren't cut. */}
      <RecordPageLayout pageKey="clients.detail">
        <RecordEditing source="clients" editor={null}>
        <PageGrid pageKey="clients.detail" record={{ source: "clients", id: c.id, row }}
          columns={{ above: ["at-a-glance", "events"], columns: [["contacts", "communications"], ["client-facts", "files"]], weights: [2, 1] }}>
          <Block id="at-a-glance" name="At a glance" h={4}>
            <AtAGlance source="clients" row={row} values={{
              assignedSalespersonId: <SalespeopleNames people={c.salespeople} empty={<T id="clients.client-detail.none">None</T>} />,
              eventCount: events.data ? events.data.length : "—",
              lastContactAt: lastContact.data === undefined ? "—" : lastContact.data ? formatBusinessDate(lastContact.data.occurredAt) : <T id="clients.glance.no-contact-yet">None yet</T>,
            }} labels={{ assignedSalespersonId: <T id="clients.client-detail.salespeople">Salespeople</T> }} sublines={{
              lastContactAt: lastContact.data && <LabelT id="labels.communication-kind" value={lastContact.data.kind}>{communicationKindLabels[lastContact.data.kind]}</LabelT>,
            }} />
          </Block>
          <Block id="client-facts" name="Client facts" w={6} h={12}>
            <RecordEditing source="clients" editor={edit.editingCard("client-facts") ? editor : null}>
            <FieldCard cardKey="client-facts" source="clients" row={row}
              title={<T id="clients.client-detail.account-info">Client facts</T>}
              action={cardActions("client-facts")}
              fields={["name", "kind", "salespeople", "notes", "createdAt"]}>
              <Section title={<T id="clients.client-detail.account-info">Client facts</T>} action={cardActions("client-facts")}>
                <div className="contact-profile client-facts-avatar">
                  <span className="company-avatar large">{initials(c.name)}</span>
                  <strong>{c.name}</strong>
                </div>
                <AccountInfo client={c} onSaved={client.replace} edit={draft && edit.editingCard("client-facts") ? { draft, inputs } : null} />
              </Section>
            </FieldCard>
            </RecordEditing>
          </Block>
          <Block id="contacts" name="Contacts" w={6} h={12}>
            <Section title={<T id="clients.client-detail.contacts">Contacts</T>} action={cardActions("contacts")}>
              {draft && edit.editingCard("contacts") ? (
                <ContactRows contacts={draft.contacts}
                  setContacts={(change) => edit.setDraft((current) => (current ? { ...current, contacts: change(current.contacts) } : current))} />
              ) : c.contacts.length ? (
                c.contacts.map((contact) => (
                  <div className="contact-profile" key={contact.id}>
                    <span className="avatar">{initials(contact.name)}</span>
                    <div>
                      <strong>{contact.name}</strong>
                      <small>
                        <LabelT id="labels.contact-role" value={contact.role}>{contactRoleLabels[contact.role]}</LabelT> ·{" "}
                        {contact.email === null ? hidden(contact.email) : <EmailText email={contact.email} />} · {contact.phone === null ? hidden(contact.phone) : formatPhone(contact.phone) || "—"}
                      </small>
                    </div>
                  </div>
                ))
              ) : (
                <EmptyState
                  title={<T id="clients.client-detail.no-contacts">No contacts</T>}
                  description={<T id="clients.client-detail.add-contacts-from-edit">{"Add contacts with this card's Edit."}</T>}
                />
              )}
            </Section>
          </Block>
          <Block id="events" name="Events" w={12} h={12}>
            <Section title={<T id="clients.client-detail.events">Events</T>}>
              <EventTable events={events.data ?? []} error={events.error} onSaved={() => events.reload()} allRows />
            </Section>
          </Block>
          <Block id="communications" name="Communications" w={12} h={14}>
            <CommunicationLog target={{ clientId: c.id }} />
          </Block>
          <Block id="files" name="Files" w={12} h={12}>
            <Attachments recordType="client" recordId={c.id} title="Client files" />
          </Block>
        </PageGrid>
        </RecordEditing>
      </RecordPageLayout>
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="clients.client-detail.archive-this-client">Archive this client?</T>}
        onConfirm={async () => {
          await clientsApi.setArchived(c.id, true);
          setArchive(false);
          navigate("/sales/network");
        }}
      >
        <T id="clients.client-detail.will-be-hidden-from-the" values={{ name: c.name }}>{"{name} will be hidden from the client list. You can restore it from Show archived."}</T>
      </ConfirmationDialog>
    </>
  );
}
