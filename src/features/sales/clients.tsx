import { fieldAvailable } from "../../../shared/field-availability";
import { RecordPlaceholder, created, EmailText, RecordLoadError, RecordBubble } from "../../components/shared";
import { TrailBackLink } from "../../app/navigation-trail";
import { useDeletable } from "../../app/live-edit/deletable";
import { formatPhone } from "../../../shared/phone";
import { Dropdown } from "../../components/ui/Dropdown";
import { Allowed, usePermissions } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard, useShownFields } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useId, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Plus, TriangleAlert, Users } from "lucide-react";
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
  Section,
  ConfirmationDialog,
  EmptyState,
  FormField,
  ErrorText,
  FormDrawer,
  InfoItem,
  AddField,
  MissingBanner,
  OptionalGroup,
  RequiredGroup,
  RequiredStatus,
  useRequiredFields,
} from "../../components/shared";
import { contactsProblem, EditingMark, PageEditActions, RecordTitleInput, usePageEdit, type EditCheck, type PageEdit } from "../../components/shared/page-edit";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { communicationsApi } from "../../services/communications";
import { communicationKindLabels } from "../../../shared/communications";
import { formatBusinessDate } from "../../../shared/time";
import { EventTable } from "../events/event-list";
import { Attachments } from "../common/attachments";
import { CommunicationLog, followUpPerson } from "../common/communications";
import { StaleReload, isStale } from "../../components/stale-reload";
import "./clients.css";

import { initials, hidden } from "../../components/record-display";
import { RoundCheck } from "../../components/ui/round-check";
import { useTableWhere } from "../../components/table-filters";
import { T, useCopy, LabelT } from "../../app/copy";
import { clientScope } from "../../../shared/policy";
import { SalespeopleNames, SalespeoplePicker, salespeopleText } from "../events/event-salesperson";

// A client's salespeople (the first is the lead one) as ids.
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

// The client page's Client facts card: Name, Type, Salespeople
// (several, the first the lead one), Tags, the contact count and
// Notes. The page's Edit turns each stored one into its input where the value
// was (`inputs`; null or missing: read-only, as the contact count always is).
// The name is edited in the page's title; a Person client's name is its
// Primary POC's, edited in Contacts.
function AccountInfo({ client, draft, inputs }: { client: Client; draft: ClientDraft | null; inputs: ClientInputs }) {
  const editing = draft !== null;
  const input = (key: string) => inputs[key] ?? undefined;
  const none = <T id="clients.client-detail.none">None</T>;
  return (
    <>
      <div className="info-grid account-info">
        <InfoItem label={<T id="clients.client-detail.name">Name</T>} editing={editing}>
          {(draft ? clientNameFor(draft) : client.name) || "—"}
        </InfoItem>
        {fieldAvailable("clients", "kind") && (
          <InfoItem label={<T id="clients.client-detail.type">Type</T>} editing={editing} input={input("kind")}>
            {client.kind === "person" ? <T id="clients.client-detail.person">Person</T> : <T id="clients.client-detail.organization">Organization</T>}
          </InfoItem>
        )}
        {fieldAvailable("clients", "assignedSalespersonId") && (
          <InfoItem label={<T id="clients.client-detail.salespeople">Salespeople</T>} editing={editing} input={input("salespeople")}>
            <SalespeopleNames people={client.salespeople} empty={none} />
          </InfoItem>
        )}
        <InfoItem label={<T id="clients.client-detail.tags">Tags</T>} editing={editing} input={input("tags")}>
          {client.tags.join(", ") || none}
        </InfoItem>
        <InfoItem label={<T id="clients.client-detail.contacts">Contacts</T>} editing={editing}>{(draft ?? client).contacts.length}</InfoItem>
      </div>
      {/* Company settings › Fields can make Notes unavailable for Clients. */}
      {fieldAvailable("clients", "notes") && (
        <InfoItem wide label={<T id="clients.client-detail.notes">Notes</T>} editing={editing} input={input("notes")}>
          {client.notes || <T id="clients.client-detail.no-notes-yet">No notes yet.</T>}
        </InfoItem>
      )}
    </>
  );
}

// Real client records, replacing the prototype's mock clients.
export function ClientList() {
  const { can } = usePermissions();
  const searchClientsOrContactsPlaceholder = useCopy("clients.client-list.search-clients-or-contacts.placeholder", "Search clients or contacts…");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""], archived: [archived, setArchived, false] });
  const [create, setCreate] = useState(false);
  // The API searches client and contact names across every client.
  const term = useDebounced(search.trim());
  // Layout-added filters run on the server so paging stays right.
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
      // With no Open column the name opens the client; a Person
      // client's name is its Primary POC's, edited on the client page.
      cell: (c) => (
        <span className="company-cell">
          <span className="company-avatar">
            {initials(c.row.original.name)}
          </span>
          <strong>{c.getValue() as string}</strong>
          {c.row.original.possibleDuplicateOf && (
            <span className="badge warning"><T id="clients.client-list.possible-duplicate">Possible Duplicate</T></span>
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
      header: "Primary Contact",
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
    // Every salesperson, two by name and then +N.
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
            <T id="clients.client-list.new-client">New Client</T>
          </Button>
        </Allowed>
      </PageHeader>
      <PageGrid pageKey="clients.list">
        <Block id="list" name="List" h={24}>
          <FilterBar table="clients.client-list" state={filters}>
            <FilterItem id="search" name="Search">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={searchClientsOrContactsPlaceholder} copyId="clients.client-list.search-clients-or-contacts.placeholder"
              />
            </FilterItem>
            <FilterItem id="archived" name="Show archived">
              <label className="checkbox-filter">
                <RoundCheck
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                <T id="clients.client-list.show-archived">Show Archived</T>
              </label>
            </FilterItem>
            <span className="result-count">
              {clients.hasMore ? <T id="clients.client-list.clients-2" values={{ dataCount: data.length }}>{"{dataCount}+ clients"}</T> : <T id="clients.client-list.clients-3" values={{ dataCount: data.length }}>{"{dataCount} clients"}</T>}
            </span>
          </FilterBar>
          {clients.error ? (
            <ErrorText message={clients.error} />
          ) : (
          <DataTable loading={!clients.data} search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="clients.client-list"
            data={data}
            columns={columns}
            onRow={(client) => navigate(`/clients/${client.id}`)}
            label={<T id="clients.client-list.clients-4">clients</T>}
            empty={{
              title: <T id="clients.client-list.empty">No clients yet.</T>,
              icon: Users,
              action: { label: <T id="clients.client-list.new-client">New Client</T>, onClick: () => setCreate(true), allowed: "clients.write" },
            }}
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
  // A manager picks a new client's salespeople; someone who sees only
  // their own clients is the new client's salesperson.
  const { actor } = usePermissions();
  const picksSalespeople = !client && actor !== null && clientScope(actor) === "all";
  const [salespeopleIds, setSalespeopleIds] = useState<string[]>([]);
  const [contactRows, setContacts] = useState<ContactDraft[]>(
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
  // Create anyway, after a possible duplicate.
  const anyway = useRef(false);
  const nameId = useId();
  // A Person client is named for its Primary POC, so its name isn't
  // entered separately; switching to Organization keeps that name, now editable.
  const person = kind === "person";
  const changeKind = (next: Client["kind"]) => {
    if (person && next === "organization") setName(clientNameFor({ name, kind, contacts: contactRows }));
    setKind(next);
  };
  // A Person client's name comes from its Primary POC, so only an
  // Organization's name is asked for in the Required box.
  const required = useRequiredFields<"name">({ name: person || Boolean(name.trim()) });
  const nameMissing = required.shows("name");
  const save = async (allowDuplicate: boolean) => {
    if (!required.attempt()) return document.getElementById(nameId)?.focus();
    // A new contact row left blank (New client starts with one) is left
    // out, so a client can be created from its name alone.
    const contacts = contactRows.filter((contact) =>
      contact.id || [contact.name, contact.email, contact.phone, contact.notes].some((value) => value?.trim()));
    if (person && !personPoc(contacts)) return setError("A Person client needs a Primary POC contact.");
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
      if (!client) {
        const made = await clientsApi.create(input);
        // New client opens the new client's page, so the toast has no Open.
        return created({
          lead: <T id="clients.new-client.client-created">Client created</T>,
          name: made.name,
          id: made.id,
          done: () => { onSaved(made); onClose(); },
        });
      }
      onSaved(await clientsApi.update(client.id, { ...input, updatedAt: client.updatedAt }));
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
      add={!client}
      onClose={onClose}
      title={client ? <T id="clients.client-form-fields.edit-client">Edit Client</T> : <T id="clients.client-form-fields.new-client">New Client</T>}
      onSubmit={() => {
        const allowDuplicate = anyway.current;
        anyway.current = false;
        return save(allowDuplicate);
      }}
      before={<ErrorText message={conflict} />}
      error={error}
      saving={saving}
      // Nothing red until the first Create client.
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={client ? <T id="clients.client-form-fields.save-client">Save Client</T> : <T id="clients.new-client.create">Create Client</T>}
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
          {/* Submits the form, so Create anyway plays the same check. */}
          <Button
            type="submit"
            variant="outline"
            disabled={saving}
            onClick={() => { anyway.current = true; }}
          >
            <T id="clients.client-form-fields.create-anyway">Create Anyway</T>
          </Button>
        </div>
      )}
      <RequiredGroup>
        {person ? (
          <p className="muted"><T id="clients.client-form-fields.person-named-for-poc">A Person client is named for its Primary POC contact.</T></p>
        ) : (
          <AddField label={<T id="clients.client-form-fields.name">Name</T>} htmlFor={nameId} required
            error={nameMissing ? <T id="clients.new-client.name-missing">Give the client a name.</T> : undefined} errorId={`${nameId}-error`}>
            <input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-required="true"
              aria-invalid={nameMissing || undefined}
              aria-describedby={nameMissing ? `${nameId}-error` : undefined}
              autoFocus
            />
          </AddField>
        )}
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="clients.new-client.banner">Fill in Name to create the client.</T>
      </MissingBanner>}
      <OptionalGroup>
        <AddField label={<T id="clients.client-form-fields.type">Type</T>} htmlFor={`${nameId}-type`}>
          <Dropdown
            id={`${nameId}-type`}
            value={kind}
            onChange={(e) => changeKind(e.target.value as Client["kind"])}
          >
            <option value="organization">Organization</option>
            <option value="person">Person</option>
          </Dropdown>
        </AddField>
        {picksSalespeople && (
          <AddField label={<T id="clients.client-form-fields.salespeople">Salespeople</T>}>
            <SalespeoplePicker value={salespeopleIds} onChange={setSalespeopleIds} />
          </AddField>
        )}
        <AddField label={<T id="clients.client-form-fields.tags">Tags</T>} htmlFor={`${nameId}-tags`}
          hint={<T id="clients.client-form-fields.separate-tags-with-commas">Separate tags with commas.</T>}>
          <input id={`${nameId}-tags`} value={tags} onChange={(e) => setTags(e.target.value)} />
        </AddField>
        {shows("notes") && (
          <AddField label={<T id="clients.client-form-fields.notes">Notes</T>} htmlFor={`${nameId}-notes`}>
            <textarea
              id={`${nameId}-notes`}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </AddField>
        )}
        <h3 className="form-subheading"><T id="clients.client-form-fields.contacts">Contacts</T></h3>
        <ContactRows contacts={contactRows} setContacts={setContacts} />
      </OptionalGroup>
    </FormDrawer>
  );
}

// The client page's Edit (page-wide, as on the event page): the record's
// fields and contacts, one draft.
type ClientDraft = {
  name: string;
  kind: Client["kind"];
  salespeopleIds: string[];
  tags: string;
  notes: string;
  contacts: ContactDraft[];
};
// Each field's input by its key; null: shown as its value.
type ClientInputs = Partial<Record<string, ReactNode | null>>;
const clientDraftOf = (client: Client): ClientDraft => ({
  name: client.name,
  kind: client.kind,
  salespeopleIds: salespersonIds(client),
  tags: client.tags.join(", "),
  notes: client.notes,
  contacts: client.contacts.map(draftOf),
});
// What stops Save changes, in the page's reading order: the name in the
// header, then Contacts.
const clientChecks: EditCheck<ClientDraft>[] = [
  (draft) => draft.kind !== "person" && !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => draft.kind === "person" && !personPoc(draft.contacts) &&
    { field: "contacts", message: "Contacts: a Person client needs a Primary POC contact." },
  (draft) => contactsProblem(draft.contacts, { list: "contacts", card: "Contacts", row: "Contact" }),
];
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

// A client's contacts as inputs: the create drawer and the page's Edit.
// `field` (the page's Edit) marks each input so Save changes can point at it.
function ContactRows({ contacts, setContacts, field }: {
  contacts: ContactDraft[];
  setContacts: (change: (current: ContactDraft[]) => ContactDraft[]) => void;
  field?: PageEdit<ClientDraft>["field"];
}) {
  const update = (key: string, patch: Partial<ContactDraft>) =>
    setContacts((current) =>
      current.map((contact) =>
        contact.key === key ? { ...contact, ...patch } : contact,
      ),
    );
  const at = (contact: ContactDraft, part: "name" | "email") => field?.(`contacts.${contact.key}.${part}`, part === "name");
  return (
    <>
        {contacts.map((contact, index) => (
          <fieldset
            className="form-group"
            key={contact.key}
            aria-label={`Contact ${index + 1}`}
          >
            <div className="form-grid">
              <FormField label={<T id="clients.client-form-fields.contact-name">Contact Name *</T>}>
                <input
                  value={contact.name}
                  onChange={(e) => update(contact.key, { name: e.target.value })}
                  {...at(contact, "name")}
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
                      {...at(contact, "email")}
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
              <T id="clients.client-form-fields.remove-contact">Remove Contact</T>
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
          <Plus size={14} /><T id="clients.client-form-fields.add-contact">{" Add Contact"}</T>
        </Button>
    </>
  );
}

// The page's code-default columns, for its grid and its placeholder.
const clientColumns = { above: ["at-a-glance", "events"], columns: [["contacts", "communications"], ["client-facts", "files"]], weights: [2, 1] };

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
  // The glance's Last contact, the newest communication.
  const lastContact = useResource(["communications", "clientId", id, "last"], async () => (await communicationsApi.list({ clientId: id })).rows[0] ?? null);
  const [archive, setArchive] = useOpenFor(id);
  const { actor, can } = usePermissions();
  // One Edit for the page (as on the event page): Client facts and Contacts
  // in one draft, saved through the client's own update.
  const edit = usePageEdit({
    record: client.data,
    canEdit: can("clients.write"),
    draftOf: clientDraftOf,
    checks: clientChecks,
    save: saveClientDraft,
    load: clientsApi.get,
    onSaved: client.replace,
    what: "client",
  });
  // A 403 is the no-access page; other errors keep the error line.
  if (client.error)
    return <RecordLoadError load={client} backTo="/sales/network"
      title={<T id="clients.client-detail.no-access">You can't open this client</T>}
      trail={<TrailBackLink to="/sales/network"><T id="clients.client-detail.all-clients">← All Clients</T></TrailBackLink>} />;
  const c = client.data;
  if (!c) return <RecordPlaceholder pageKey="clients.detail" columns={clientColumns} />;
  const { draft, set } = edit;
  // Only managers change the Salespeople, to active people whose
  // role may be a salesperson; for anyone else they stay read-only in Edit.
  const reassigns = can("clients.write") && actor !== null && clientScope(actor) === "all";
  const salespeoplePicker = reassigns && draft
    ? <SalespeoplePicker value={draft.salespeopleIds} onChange={(ids) => set("salespeopleIds", ids)} />
    : null;
  // Each field's input. The name is edited in the page's title (a Person
  // client's is its Primary POC's, edited in Contacts); Created is calculated.
  const inputs: ClientInputs = draft
    ? {
        name: null,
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
        tags: <input aria-label="Tags" value={draft.tags} onChange={(event) => set("tags", event.target.value)} {...edit.field("tags")} />,
        notes: <textarea aria-label="Notes" rows={3} value={draft.notes} onChange={(event) => set("notes", event.target.value)} {...edit.field("notes")} />,
        createdAt: null,
      }
    : {};
  // Every field box on the page (Client facts, and any "This record" card)
  // edits the same draft.
  const editor = draft ? recordFieldEditor({ source: "clients", inputs }) : null;
  const row = c as unknown as Record<string, unknown>;
  return (
    <>
      <TrailBackLink to="/sales/network">
        <T id="clients.client-detail.all-clients">← All Clients</T>
      </TrailBackLink>
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="clients.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft && draft.kind !== "person"
          ? <RecordTitleInput label="Client Name" value={draft.name} onChange={(name) => set("name", name)} {...edit.field("name", true)} />
          : draft ? clientNameFor(draft) || c.name : c.name}
        titleAside={c.archivedAt && <span className="badge error"><T id="clients.client-detail.archived">Archived</T></span>}>
        {/* The record header rule: Edit (Cancel and Save changes while
            editing), then More with Archive (Restore once archived). */}
        <RecordHeaderActions
          edit={edit.canEdit && <LayoutItem id="clients.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
          more={[
            can("clients.write") && (c.archivedAt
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
      {/* one overview page of cards, no tabs and no proposal tracker.
          Option A, the glance above a wide column and a rail.
          Events full width under the glance, so its dates aren't cut. */}
      <RecordPageLayout pageKey="clients.detail">
        <RecordEditing source="clients" editor={editor}>
        <PageGrid pageKey="clients.detail" record={{ source: "clients", id: c.id, row }}
          columns={clientColumns}>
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
            <FieldCard cardKey="client-facts" source="clients" row={row}
              title={<T id="clients.client-detail.account-info">Client Facts</T>}
              fields={["name", "kind", "salespeople", "notes", "createdAt"]}>
              <Section title={<T id="clients.client-detail.account-info">Client Facts</T>}>
                <div className="contact-profile client-facts-avatar">
                  <span className="company-avatar large">{initials(c.name)}</span>
                  <strong>{draft ? clientNameFor(draft) || c.name : c.name}</strong>
                </div>
                <AccountInfo client={c} draft={draft} inputs={inputs} />
              </Section>
            </FieldCard>
          </Block>
          <Block id="contacts" name="Contacts" w={6} h={12}>
            <Section title={<T id="clients.client-detail.contacts">Contacts</T>}>
              {draft ? (
                <div className="record-contact-rows" {...edit.field("contacts")}>
                  <ContactRows contacts={draft.contacts} field={edit.field}
                    setContacts={(change) => edit.update("contacts", change)} />
                </div>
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
                <EmptyState icon={Users}
                  title={<T id="clients.client-detail.no-contacts">No contacts</T>}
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
            <CommunicationLog target={{ clientId: c.id }} salesperson={followUpPerson(c)} />
          </Block>
          <Block id="files" name="Files" w={12} h={12}>
            <Attachments recordType="client" recordId={c.id} title="Client Files" />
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
