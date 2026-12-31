import { AddressInput } from "../events/address-input";
import { created, EmailText, RecordLoadError, RecordBubble } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { TrailBackLink } from "../../app/navigation-trail";
import { formatPhone } from "../../../shared/phone";
import { useDeletable } from "../../app/live-edit/deletable";
import { Dropdown } from "../../components/ui/Dropdown";
import { Allowed, usePermissions } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard, useShownFields } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useId, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Plus } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import {
  jurisdictionSchema,
  venueContactRoleSchema,
  type Venue,
  type VenueInput,
} from "../../../shared/core-records";
import { allPages, eventsApi, venuesApi } from "../../services/core";
import { StaleReload, isStale } from "../../components/stale-reload";
import { useResource } from "../../app/useResource";
import { useOpenFor } from "../../app/useOpenFor";
import { useDebounced, usePagedList } from "../../app/paging";
import {
  PageHeader,
  Button,
  SearchInput,
  FilterBar,
  DataTable,
  Section,
  ConfirmationDialog,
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
import { businessToday, formatBusinessDate } from "../../../shared/time";
import { EventTable } from "../events/event-list";
import { Attachments } from "../common/attachments";
import { RoundCheck } from "../../components/ui/round-check";
import { useTableWhere } from "../../components/table-filters";
import { Plural, T, useCopy, LabelT } from "../../app/copy";
import { useFilterSet } from "../../components/filter-row";

const contactRoleLabels = { manager: "Manager", coordinator: "Coordinator" };

// Venues: reused across events, with the areas used for layouts.
export function VenueList() {
  const { can } = usePermissions();
  const searchVenuesPlaceholder = useCopy("venues.venue-list.search-venues.placeholder", "Search venues…");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""], archived: [archived, setArchived, false] });
  const [create, setCreate] = useState(false);
  // The API searches names and addresses across every venue.
  const term = useDebounced(search.trim());
  const tableWhere = useTableWhere("venues.venue-list");
  const venues = usePagedList(
    ["venues", "list", archived, term, tableWhere],
    (cursor) => venuesApi.list({ archived, search: term || undefined, tableWhere }, cursor),
  );
  const deletable = useDeletable("venue", () => venues.reload());
  const data = venues.data ?? [];
  const edit = async (venue: Venue, change: { name?: string; address?: string; jurisdiction?: Venue["jurisdiction"]; areas?: VenueInput["areas"] }) => {
    const current = await venuesApi.get(venue.id);
    await venuesApi.update(venue.id, {
      name: change.name ?? current.name, address: change.address ?? current.address,
      jurisdiction: change.jurisdiction !== undefined ? change.jurisdiction : current.jurisdiction,
      loadInNotes: current.loadInNotes, parkingNotes: current.parkingNotes,
      areas: change.areas ?? current.areas, updatedAt: current.updatedAt,
    });
    venues.reload();
  };
  const columns: ColumnDef<Venue, unknown>[] = [
    // With no Open column the name opens the record; rename it there.
    { accessorKey: "name", header: "Venue" },
    { accessorKey: "address", header: "Address", meta: { edit: "text", canEdit: () => can("venues.write"), onEdit: (row, value) => edit(row, { address: value }) } },
    {
      id: "jurisdiction",
      header: "Jurisdiction",
      accessorFn: (venue) => venue.jurisdiction ?? "—",
      meta: { edit: "select", canEdit: () => can("venues.write"),
        editValue: (row) => row.jurisdiction ?? "",
        editOptions: [{ value: "", label: "None" }, ...jurisdictionSchema.options.map((value) => ({ value, label: value }))],
        onEdit: (row, value) => edit(row, { jurisdiction: value ? jurisdictionSchema.parse(value) : null }) },
    },
    {
      id: "areas",
      header: "Areas",
      accessorFn: (venue) => venue.areas.map((area) => area.name).join(", "),
      meta: { edit: "text", canEdit: () => can("venues.write"),
        onEdit: (row, value) => edit(row, { areas: value.split(",").map((part, index) => ({
          id: row.areas[index]?.id, name: part.trim() })).filter((area) => area.name) }) },
    },
  ];
  return (
    <>
      <PageHeader pageKey="venues.list"
        title={<T id="venues.venue-list.venues">Venues</T>}
        subtitle={<T id="venues.venue-list.addresses-areas-and-load-in">Addresses, areas and load-in details, ready for every event.</T>}
        eyebrow={<T id="venues.venue-list.venues">Venues</T>}
      >
        <Allowed action="venues.write">
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="venues.venue-list.new-venue">New Venue</T>
          </Button>
        </Allowed>
      </PageHeader>
      <PageGrid pageKey="venues.list">
        <Block id="list" name="List" h={24}>
          <FilterBar table="venues.venue-list" state={filters}>
            <FilterItem id="search" name="Search">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={searchVenuesPlaceholder} copyId="venues.venue-list.search-venues.placeholder"
              />
            </FilterItem>
            <FilterItem id="archived" name="Show Archived">
              <label className="checkbox-filter">
                <RoundCheck
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                <T id="venues.venue-list.show-archived">Show Archived</T>
              </label>
            </FilterItem>
            <span className="result-count">
              {venues.hasMore ? <T id="venues.venue-list.venues-2" values={{ dataCount: data.length }}>{"{dataCount}+ venues"}</T> : <Plural id="venues.venue-list.venues-3" count={data.length} values={{ dataCount: data.length }} one="{dataCount} venue" other="{dataCount} venues" />}
            </span>
          </FilterBar>
          {venues.error ? (
            <ErrorText message={venues.error} />
          ) : (
          <DataTable loading={!venues.data} search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="venues.venue-list"
            data={data}
            columns={columns}
            onRow={(venue) => navigate(`/venues/${venue.id}`)}
            label={<T id="venues.venue-list.venues-4">venues</T>} labelOne={<T id="venues.venue-list.venues-4-one">venue</T>}
            exportName="venues"
            exportAll={venues.loadAll}
            paging={venues}
          />
          )}
        </Block>
      </PageGrid>
      {create && (
        <VenueForm
          onClose={() => setCreate(false)}
          onSaved={(venue) => navigate(`/venues/${venue.id}`)}
        />
      )}
    </>
  );
}

type Row<T> = T & { key: string };
let nextKey = 0;
const keyed = <T,>(value: T): Row<T> => ({ ...value, key: `row-${nextKey++}` });

type AreaRow = Row<{ id?: string; name: string }>;
type VenueContactRow = Row<NonNullable<VenueInput["contacts"]>[number]>;
type Setter<T> = (change: (current: T) => T) => void;

// A venue's areas and contacts as inputs: the create drawer and the page's
// Edit. Contacts null: hidden from this user, left alone. `field`
// (the page's Edit) marks each input so Save changes can point at it.
type FieldMark = PageEdit<VenueDraft>["field"];
function AreaRows({ areas, setAreas, field }: { areas: AreaRow[]; setAreas: Setter<AreaRow[]>; field?: FieldMark }) {
  return (
    <>
        {areas.map((area, index) => (
          <div className="inline-row" key={area.key}>
            <FormField label={<T id="venues.venue-form-fields.area" values={{ value: index + 1 }}>{"Area {value}"}</T>}>
              <input
                value={area.name}
                {...field?.(`areas.${area.key}.name`, true)}
                onChange={(e) =>
                  setAreas((current) =>
                    current.map((other) =>
                      other.key === area.key
                        ? { ...other, name: e.target.value }
                        : other,
                    ),
                  )
                }
              />
            </FormField>
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setAreas((current) =>
                  current.filter((other) => other.key !== area.key),
                )
              }
            >
              <T id="venues.venue-form-fields.remove-area">Remove Area</T>
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => setAreas((current) => [...current, keyed({ name: "" })])}
        >
          <Plus size={14} /><T id="venues.venue-form-fields.add-area">{" Add Area"}</T>
        </Button>
    </>
  );
}
function VenueContactRows({ contacts, setContacts, field }: { contacts: VenueContactRow[] | null; setContacts: Setter<VenueContactRow[] | null>; field?: FieldMark }) {
  return (
    <>
        {contacts === null ? (
          <p className="muted">
            <T id="venues.venue-form-fields.venue-contacts-are-visible-to">Your role can't see venue contacts.</T>
          </p>
        ) : (
          <>
            {contacts.map((contact, index) => (
              <fieldset
                className="form-group"
                key={contact.key}
                aria-label={`Venue Contact ${index + 1}`}
              >
                <div className="form-grid">
                  {(["name", "email", "phone"] as const).map((part) => (
                    <FormField
                      key={part}
                      label={
                        part === "name"
                          ? <T id="venues.venue-form-fields.contact-name">Contact Name *</T>
                          : part === "email"
                            ? <T id="venues.venue-form-fields.email">Email</T>
                            : <T id="venues.venue-form-fields.phone">Phone</T>
                      }
                    >
                      <input
                        value={contact[part] ?? ""}
                        {...(part === "phone" ? {} : field?.(`contacts.${contact.key}.${part}`, part === "name"))}
                        onChange={(e) =>
                          setContacts((current) =>
                            (current ?? []).map((other) =>
                              other.key === contact.key
                                ? { ...other, [part]: e.target.value }
                                : other,
                            ),
                          )
                        }
                      />
                    </FormField>
                  ))}
                  <FormField label={<T id="venues.venue-form-fields.role">Role</T>}>
                    <Dropdown
                      value={contact.role}
                      onChange={(e) =>
                        setContacts((current) =>
                          (current ?? []).map((other) =>
                            other.key === contact.key
                              ? {
                                  ...other,
                                  role: venueContactRoleSchema.parse(
                                    e.target.value,
                                  ),
                                }
                              : other,
                          ),
                        )
                      }
                    >
                      {venueContactRoleSchema.options.map((role) => (
                        <option key={role} value={role}>
                          {contactRoleLabels[role]}
                        </option>
                      ))}
                    </Dropdown>
                  </FormField>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() =>
                    setContacts((current) =>
                      (current ?? []).filter(
                        (other) => other.key !== contact.key,
                      ),
                    )
                  }
                >
                  <T id="venues.venue-form-fields.remove-contact">Remove Contact</T>
                </Button>
              </fieldset>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setContacts((current) => [
                  ...(current ?? []),
                  keyed({
                    name: "",
                    role: "manager" as const,
                    email: "",
                    phone: "",
                  }),
                ])
              }
            >
              <Plus size={14} /><T id="venues.venue-form-fields.add-venue-contact">{" Add Venue Contact"}</T>
            </Button>
          </>
        )}
    </>
  );
}

// The venue page's Edit: the record's fields, areas and contacts in one draft.
type VenueDraft = {
  name: string;
  address: string;
  jurisdiction: string;
  loadInNotes: string;
  parkingNotes: string;
  areas: AreaRow[];
  contacts: VenueContactRow[] | null;
};
const venueDraftOf = (venue: Venue): VenueDraft => ({
  name: venue.name,
  address: venue.address,
  jurisdiction: venue.jurisdiction ?? "",
  loadInNotes: venue.loadInNotes,
  parkingNotes: venue.parkingNotes,
  areas: venue.areas.map((area) => ({ id: area.id, name: area.name, key: area.id })),
  contacts: venue.contacts?.map((contact) => ({ ...contact, key: contact.id })) ?? null,
});
// What Save changes checks, in reading order: the name (the page title), Venue
// facts' areas, then Contacts.
const venueChecks: EditCheck<VenueDraft>[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => {
    const at = draft.areas.findIndex((area) => !area.name.trim());
    return at >= 0 && { field: `areas.${draft.areas[at].key}.name`, message: `Venue Facts › Area ${at + 1}: the area name is required.` };
  },
  (draft) => contactsProblem(draft.contacts, { list: "contacts", card: "Contacts", row: "Venue contact" }),
];
const saveVenueDraft = (venue: Venue, draft: VenueDraft) =>
  venuesApi.update(venue.id, {
    name: draft.name,
    address: draft.address,
    jurisdiction: draft.jurisdiction ? jurisdictionSchema.parse(draft.jurisdiction) : null,
    loadInNotes: draft.loadInNotes,
    parkingNotes: draft.parkingNotes,
    areas: draft.areas.map(({ id, name }) => ({ id, name })),
    contacts: draft.contacts?.map(({ id, name, role, email, phone }) => ({ id, name, role, email, phone })),
    updatedAt: venue.updatedAt,
  });

type VenueFormProps = {
  venue?: Venue;
  onClose: () => void;
  onSaved: (venue: Venue) => void;
};

// Edits reload the current version when the save was made from a stale copy
export function VenueForm(props: VenueFormProps) {
  return (
    <StaleReload
      record={props.venue}
      load={(id) => venuesApi.get(id)}
      what="venue"
    >
      {({ record, conflict, onStale }) => (
        <VenueFormFields
          key={record?.updatedAt ?? "new"}
          {...props}
          venue={record}
          conflict={conflict}
          onStale={onStale}
        />
      )}
    </StaleReload>
  );
}

function VenueFormFields({
  venue,
  onClose,
  onSaved,
  conflict,
  onStale,
}: VenueFormProps & { conflict: string; onStale: () => Promise<void> }) {
  const shownFacts = useShownFields("venues.detail", "venue-facts");
  const shows = (field: string) => !venue || shownFacts(field);
  const [name, setName] = useState(venue?.name ?? "");
  const [address, setAddress] = useState(venue?.address ?? "");
  const [jurisdiction, setJurisdiction] = useState<string>(
    venue?.jurisdiction ?? "",
  );
  const [loadInNotes, setLoadInNotes] = useState(venue?.loadInNotes ?? "");
  const [parkingNotes, setParkingNotes] = useState(venue?.parkingNotes ?? "");
  const [areas, setAreas] = useState<Row<{ id?: string; name: string }>[]>(
    (venue?.areas ?? []).map((area) => keyed({ id: area.id, name: area.name })),
  );
  // null: contacts are hidden from this user, so the form leaves them alone.
  const [contacts, setContacts] = useState<
    Row<NonNullable<VenueInput["contacts"]>[number]>[] | null
  >(venue ? (venue.contacts?.map(keyed) ?? null) : []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const required = useRequiredFields<"name">({ name: Boolean(name.trim()) });
  const nameMissing = required.shows("name");
  const save = async () => {
    if (!required.attempt()) return document.getElementById(nameId)?.focus();
    if (areas.some((area) => !area.name.trim()))
      return setError("Every area needs a name.");
    if (contacts?.some((contact) => !contact.name.trim()))
      return setError("Every venue contact needs a name.");
    const input: VenueInput = {
      name,
      address,
      jurisdiction: jurisdiction ? jurisdictionSchema.parse(jurisdiction) : null,
      loadInNotes,
      parkingNotes,
      areas: areas.map(({ id, name }) => ({ id, name })),
      contacts: contacts?.map(({ id, name, role, email, phone }) => ({
        id,
        name,
        role,
        email,
        phone,
      })),
    };
    setSaving(true);
    setError("");
    try {
      if (!venue) {
        const made = await venuesApi.create(input);
        // New venue opens the new venue's page, so the toast has no Open.
        return created({
          lead: <T id="venues.new-venue.venue-created">Venue created</T>,
          name: made.name,
          id: made.id,
          done: () => { onSaved(made); onClose(); },
        });
      }
      onSaved(await venuesApi.update(venue.id, { ...input, updatedAt: venue.updatedAt }));
      onClose();
    } catch (e) {
      if (venue && isStale(e)) {
        await onStale();
        return;
      }
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      add={!venue}
      onClose={onClose}
      title={venue ? <T id="venues.venue-form-fields.edit-venue">Edit Venue</T> : <T id="venues.venue-form-fields.new-venue">New Venue</T>}
      onSubmit={save}
      before={<ErrorText message={conflict} />}
      error={error}
      saving={saving}
      // Nothing red until the first Create venue.
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={venue ? <T id="venues.venue-form-fields.save-venue">Save Venue</T> : <T id="venues.new-venue.create">Create Venue</T>}
      cancelLabel={<T id="venues.venue-form-fields.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <AddField label={<T id="venues.venue-form-fields.name">Name</T>} htmlFor={nameId} required
          error={nameMissing ? <T id="venues.new-venue.name-missing">Give the venue a name.</T> : undefined} errorId={`${nameId}-error`}>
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
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="venues.new-venue.banner">Fill in Name to create the venue.</T>
      </MissingBanner>}
      <OptionalGroup>
        {shows("address") && (
          <AddField label={<T id="venues.venue-form-fields.address">Address</T>} htmlFor={`${nameId}-address`}>
            <AddressInput id={`${nameId}-address`} rows={2} aria-label="Address" value={address} onChange={setAddress} />
          </AddField>
        )}
        {shows("jurisdiction") && (
          <AddField label={<T id="venues.venue-form-fields.jurisdiction">Jurisdiction</T>} htmlFor={`${nameId}-jurisdiction`}>
            <Dropdown
              id={`${nameId}-jurisdiction`}
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
            >
              <option value="">Not set</option>
              {jurisdictionSchema.options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </Dropdown>
          </AddField>
        )}
        {shows("loadInNotes") && (
          <AddField label={<T id="venues.venue-form-fields.load-in-notes">Load-In Notes</T>} htmlFor={`${nameId}-load-in`}>
            <textarea
              id={`${nameId}-load-in`}
              rows={2}
              value={loadInNotes}
              onChange={(e) => setLoadInNotes(e.target.value)}
            />
          </AddField>
        )}
        {shows("parkingNotes") && (
          <AddField label={<T id="venues.venue-form-fields.parking-notes">Parking Notes</T>} htmlFor={`${nameId}-parking`}>
            <textarea
              id={`${nameId}-parking`}
              rows={2}
              value={parkingNotes}
              onChange={(e) => setParkingNotes(e.target.value)}
            />
          </AddField>
        )}
        <h3 className="form-subheading"><T id="venues.venue-form-fields.areas">Areas</T></h3>
        <AreaRows areas={areas} setAreas={setAreas} />
        <h3 className="form-subheading"><T id="venues.venue-form-fields.venue-contacts">Venue Contacts</T></h3>
        <VenueContactRows contacts={contacts} setContacts={setContacts} />
      </OptionalGroup>
    </FormDrawer>
  );
}

// The page's code-default columns, for its grid and its placeholder.
const venueColumns = { above: ["at-a-glance", "event-history"], columns: [["venue-facts", "floor-plans", "aerial-images"], ["venue-contacts"]], weights: [2, 1] };

export function VenueDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const venue = useResource(
    ["venues", id],
    () => venuesApi.get(id),
  );
  const events = useResource(
    ["events", { venueId: id }, "all"],
    () => allPages((cursor) => eventsApi.list({ venueId: id }, cursor)),
  );
  const [archive, setArchive] = useOpenFor(id);
  const { can } = usePermissions();
  // One Edit for the page (as on the event and client pages): Venue facts and
  // Contacts in one draft, saved through the venue's own update.
  const edit = usePageEdit({
    record: venue.data,
    canEdit: can("venues.write"),
    draftOf: venueDraftOf,
    checks: venueChecks,
    save: saveVenueDraft,
    load: venuesApi.get,
    onSaved: venue.replace,
    what: "venue",
  });
  const back = (
    <TrailBackLink to="/sales/network?view=venues">
      <T id="venues.venue-detail.all-venues">← All Venues</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; other errors keep the error line.
  if (venue.error)
    return <RecordLoadError load={venue} backTo="/sales/network?view=venues" trail={back}
      title={<T id="venues.venue-detail.no-access">You can't open this venue</T>} />;
  const v = venue.data;
  if (!v) return <RecordPlaceholder pageKey="venues.detail" columns={venueColumns} />;
  const { draft, set } = edit;
  const text = (key: "address" | "loadInNotes" | "parkingNotes", label: string, rows = 0) =>
    draft &&
    // The Address box suggests Google Maps places as you type.
    (key === "address" ? (
      <AddressInput rows={rows} aria-label={label} value={draft.address} onChange={(value) => set("address", value)} />
    ) : rows ? (
      <textarea aria-label={label} rows={rows} value={draft[key]} onChange={(event) => set(key, event.target.value)} {...edit.field(key)} />
    ) : (
      <input aria-label={label} value={draft[key]} onChange={(event) => set(key, event.target.value)} {...edit.field(key)} />
    ));
  // Each field's input. The name is edited in the page's title.
  const inputs: Partial<Record<string, ReactNode | null>> = draft
    ? {
        name: null,
        address: text("address", "Address", 2),
        jurisdiction: (
          <Dropdown aria-label="Jurisdiction" variant="field" value={draft.jurisdiction}
            options={[{ value: "", label: "Not set" }, ...jurisdictionSchema.options.map((option) => ({ value: option, label: option }))]}
            onValueChange={(next) => set("jurisdiction", next)} />
        ),
        loadInNotes: text("loadInNotes", "Load-In Notes", 2),
        parkingNotes: text("parkingNotes", "Parking Notes", 2),
        updatedAt: null,
      }
    : {};
  // Every field box on the page (Venue facts, and any "This record" card)
  // edits the same draft.
  const editor = draft ? recordFieldEditor({ source: "venues", inputs }) : null;
  const row = v as unknown as Record<string, unknown>;
  // Held = dated before today; next = the first on or after it.
  const today = businessToday();
  const dated = (events.data ?? []).filter((event) => event.date).sort((a, b) => a.date.localeCompare(b.date));
  const next = dated.find((event) => event.date >= today);
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="venues.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft
          ? <RecordTitleInput label="Venue Name" value={draft.name} onChange={(name) => set("name", name)} {...edit.field("name", true)} />
          : v.name}
        titleAside={v.archivedAt && <span className="badge error"><T id="venues.venue-detail.archived">Archived</T></span>}>
        {/* The record header rule: Edit (Cancel and Save changes while
            editing), then More with Archive (Restore once archived). */}
        <RecordHeaderActions
          edit={edit.canEdit && <LayoutItem id="venues.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
          more={[
            can("venues.write") && (v.archivedAt
              ? { id: "restore", kind: "restore", text: "Restore", label: <T id="venues.venue-detail.restore">Restore</T>,
                  onSelect: async () => venue.replace(await venuesApi.setArchived(v.id, false)) }
              : { id: "archive", kind: "destructive", text: "Archive", label: <T id="venues.venue-detail.archive">Archive</T>,
                  onSelect: () => setArchive(true) }),
          ]} />
      </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="venues.detail">
        <RecordEditing source="venues" editor={editor}>
        <PageGrid pageKey="venues.detail" record={{ source: "venues", id: v.id, row }}
          columns={venueColumns}>
        <Block id="at-a-glance" name="At a Glance" h={4}>
          <AtAGlance source="venues" row={row} values={{
            jurisdiction: v.jurisdiction ?? "—",
            eventsHeld: events.data ? dated.filter((event) => event.date < today).length : "—",
            nextEvent: next ? <RecordBubble kind="event" id={next.id}>{next.title}</RecordBubble> : events.data ? <T id="venues.glance.none-booked">None booked</T> : "—",
          }} sublines={{ nextEvent: next && formatBusinessDate(next.date) }} />
        </Block>
        <Block id="venue-facts" name="Venue Facts" w={6} h={10}>
        <FieldCard cardKey="venue-facts" source="venues" row={row}
          title={<T id="venues.venue-detail.venue-details">Venue Facts</T>}
          fields={["name", "address", "jurisdiction", "loadInNotes", "parkingNotes"]}>
        <Section title={<T id="venues.venue-detail.venue-details">Venue Facts</T>}>
          {draft ? (
            <>
              <div className="info-grid">
                <InfoItem label={<T id="venues.venue-form-fields.jurisdiction">Jurisdiction</T>} editing input={inputs.jurisdiction}>{v.jurisdiction ?? "—"}</InfoItem>
                <InfoItem wide label={<T id="venues.venue-form-fields.address">Address</T>} editing input={inputs.address}>{v.address || "—"}</InfoItem>
                <InfoItem wide label={<T id="venues.venue-form-fields.load-in-notes">Load-In Notes</T>} editing input={inputs.loadInNotes}>{v.loadInNotes || "—"}</InfoItem>
                <InfoItem wide label={<T id="venues.venue-form-fields.parking-notes">Parking Notes</T>} editing input={inputs.parkingNotes}>{v.parkingNotes || "—"}</InfoItem>
              </div>
              <h3 className="form-subheading"><T id="venues.venue-form-fields.areas">Areas</T></h3>
              <AreaRows areas={draft.areas} field={edit.field} setAreas={(change) => edit.update("areas", change)} />
            </>
          ) : (<>
          <small><T id="venues.venue-detail.address">Address</T></small>
          <p>{v.address || "—"}</p>
          <small><T id="venues.venue-detail.areas">Areas</T></small>
          <p>{v.areas.map((area) => area.name).join(", ") || <T id="venues.venue-detail.no-areas-yet">No areas yet.</T>}</p>
          <small><T id="venues.venue-detail.load-in">Load-In</T></small>
          <p>{v.loadInNotes || "—"}</p>
          <small><T id="venues.venue-detail.parking">Parking</T></small>
          <p>{v.parkingNotes || "—"}</p>
          </>)}
        </Section>
        </FieldCard>
        </Block>
        <Block id="venue-contacts" name="Contacts" w={6} h={10}>
        <Section title={<T id="venues.venue-detail.venue-contacts">Contacts</T>}>
          {draft && draft.contacts !== null ? (
            <div className="record-contact-rows">
              <VenueContactRows contacts={draft.contacts} field={edit.field}
                setContacts={(change) => edit.update("contacts", change)} />
            </div>
          ) : v.contacts === null ? (
            <p className="muted">
              <T id="venues.venue-detail.venue-contacts-are-visible-to">Your role can't see venue contacts.</T>
            </p>
          ) : v.contacts.length ? (
            v.contacts.map((contact) => (
              <div className="contact-profile" key={contact.id}>
                <div>
                  <strong>{contact.name}</strong>
                  <small>
                    <LabelT id="labels.venue-contact-role" value={contact.role}>{contactRoleLabels[contact.role]}</LabelT> · <EmailText email={contact.email} /> ·{" "}
                    {formatPhone(contact.phone) || "—"}
                  </small>
                </div>
              </div>
            ))
          ) : (
            <p className="muted"><T id="venues.venue-detail.no-venue-contacts-yet">No venue contacts yet.</T></p>
          )}
        </Section>
        </Block>
        <Block id="floor-plans" name="Floor Plans" w={6} h={10}>
        <Attachments
          recordType="venue"
          recordId={v.id}
          group="floor_plan"
          title="Floor Plans"
        />
        </Block>
        <Block id="aerial-images" name="Aerial Images" w={6} h={10}>
        <Attachments
          recordType="venue"
          recordId={v.id}
          group="aerial"
          title="Aerial Images"
        />
        </Block>
        <Block id="event-history" name="Event History" w={12} h={12}>
        <Section title={<T id="venues.venue-detail.event-history">Event History</T>}>
          <EventTable events={events.data ?? []} error={events.error} allRows />
        </Section>
        </Block>
        </PageGrid>
        </RecordEditing>
      </RecordPageLayout>
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="venues.venue-detail.archive-this-venue">Archive this venue?</T>}
        onConfirm={async () => {
          await venuesApi.setArchived(v.id, true);
          setArchive(false);
          navigate("/sales/network?view=venues");
        }}
      >
        <T id="venues.venue-detail.will-no-longer-be-offered" values={{ name: v.name }}>{"{name} will no longer be offered for new events."}</T>
      </ConfirmationDialog>
    </>
  );
}
