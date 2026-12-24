import {
  created, EmailText, PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
import { TrailBackLink } from "../../app/navigation-trail";
import { useDeletable } from "../../app/live-edit/deletable";
import { formatPhone } from "../../../shared/phone";
import { Dropdown } from "../../components/ui/Dropdown";
import { usePermissions } from "../../app/permissions";
import { InventoryHeading } from "./inventory-screen";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard, useShownFields } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Plus, ExternalLink } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  isPartnerType,
  partnerVendorTypes,
  vendorMarketingStatusLabels,
  vendorMarketingStatusSchema,
  vendorTypeLabels,
  vendorFieldsSchema,
  vendorTypeSchema,
  weekdayLabels,
  weekdaySchema,
  type Vendor,
  type VendorContactInput,
  type VendorDetail as VendorRecord,
  type VendorHandle,
  type VendorInput,
  type VendorMarketingStatus,
  type VendorType,
  type Weekday,
} from "../../../shared/vendors";
import { HandleChips, HandleRows } from "./vendor-handles";
import { vendorsApi } from "../../services/vendors";
import { useResource } from "../../app/useResource";
import { useOpenFor } from "../../app/useOpenFor";
import { useDebounced, usePagedList } from "../../app/paging";
import {
  Button,
  SearchInput,
  FilterBar,
  DataTable,
  Section,
  ConfirmationDialog,
  FormField,
  LoadingSkeleton,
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
import { AtAGlance, UnlessInGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { centsLabel, kindLabels, subtypeLabel } from "./inventory-labels";
import "./vendors.css";
import { RoundCheck } from "../../components/ui/round-check";
import { useTableWhere } from "../../components/table-filters";
import { MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { T, useCopy, LabelT, joined } from "../../app/copy";

const daysLabel = (days: Weekday[]) =>
  days.map((day) => weekdayLabels[day]).join(", ") || "—";
// daysLabel on screen, with the weekday names editable.
const DaysText = ({ days }: { days: Weekday[] }) =>
  days.length ? <>{joined(days.map((day) => <LabelT id="labels.weekday" value={day}>{weekdayLabels[day]}</LabelT>), ", ")}</> : <>—</>;
const leadTimeLabel = (days: number | null) =>
  days === null ? "—" : `${days} day${days === 1 ? "" : "s"}`;
const hiddenNote = "Hidden for your role.";

// Vendor and distributor directory: distributors, rental vendors and
// event partners, with how to order from each.
export function VendorList() {
  const { can } = usePermissions();
  const searchVendorsPlaceholder = useCopy("vendors.vendor-list.search-vendors.placeholder", "Search vendors…");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""], types: [types, setTypes, []], archived: [archived, setArchived, false] });
  const [create, setCreate] = useState(false);
  const term = useDebounced(search.trim());
  const tableWhere = useTableWhere("vendors.vendor-list");
  const vendors = usePagedList(
    ["vendors", "list", archived, types, term, tableWhere],
    (cursor) =>
      vendorsApi.list(
        { archived, type: types, search: term || undefined, tableWhere },
        cursor,
      ),
  );
  const deletable = useDeletable("vendor", () => vendors.reload());
  const data = vendors.data ?? [];
  const edit = async (vendor: Vendor, change: Partial<Pick<VendorInput, "name" | "type" | "deliveryDays" | "orderCutoff" | "leadTimeDays" | "minimumOrderCents">>) => {
    const current = await vendorsApi.get(vendor.id);
    await vendorsApi.update(vendor.id, {
      name: current.name, type: current.type, portalUrl: current.portalUrl,
      orderCutoff: current.orderCutoff, deliveryDays: current.deliveryDays,
      minimumOrderCents: current.minimumOrderCents, leadTimeDays: current.leadTimeDays,
      orderingInstructions: current.orderingInstructions, notes: current.notes,
      ...change,
    });
    vendors.reload();
  };
  // The Phone column edits the main contact's phone: the first contact
  // with a phone, else the first contact. A vendor with no contacts gets one named
  // after the vendor. Contacts are FT+ only (null otherwise), so only they edit it.
  const editPhone = async (vendor: Vendor, phone: string) => {
    const current = await vendorsApi.get(vendor.id);
    const contacts = current.contacts ?? [];
    const main = contacts.findIndex((contact) => contact.phone) >= 0
      ? contacts.findIndex((contact) => contact.phone) : contacts.length ? 0 : -1;
    const next = main < 0
      ? [{ name: current.name, role: "", email: "", phone }]
      : contacts.map((contact, index) => (index === main ? { ...contact, phone } : contact));
    await vendorsApi.update(vendor.id, {
      name: current.name, type: current.type, portalUrl: current.portalUrl,
      orderCutoff: current.orderCutoff, deliveryDays: current.deliveryDays,
      minimumOrderCents: current.minimumOrderCents, leadTimeDays: current.leadTimeDays,
      orderingInstructions: current.orderingInstructions, notes: current.notes,
      contacts: next,
    });
    vendors.reload();
  };
  const columns: ColumnDef<Vendor, unknown>[] = [
    // With no Open column the name opens the record; rename it there.
    { accessorKey: "name", header: "Vendor" },
    {
      id: "type",
      header: "Type",
      accessorFn: (vendor) => vendorTypeLabels[vendor.type],
      meta: { edit: "select", canEdit: () => can("inventory.write"),
        editValue: (row) => row.type,
        editOptions: vendorTypeSchema.options.map((value) => ({ value, label: vendorTypeLabels[value] })),
        onEdit: (row, value) => edit(row, { type: vendorTypeSchema.parse(value) }) },
      cell: ({ row }) => <LabelT id="labels.vendor-type" value={row.original.type}>{vendorTypeLabels[row.original.type]}</LabelT>,
    },
    {
      id: "deliveryDays",
      header: "Delivery Days",
      accessorFn: (vendor) => daysLabel(vendor.deliveryDays),
      cell: ({ row }) => <DaysText days={row.original.deliveryDays} />,
      meta: { edit: "select", editMultiple: true, editValue: (row) => row.deliveryDays.join(","),
        canEdit: () => can("inventory.write"),
        editOptions: weekdaySchema.options.map((value) => ({ value, label: weekdayLabels[value] })),
        onEdit: (row, value) => edit(row, { deliveryDays: value ? value.split(",") as Weekday[] : [] }) },
    },
    {
      id: "orderCutoff",
      header: "Order Cutoff",
      accessorFn: (vendor) => vendor.orderCutoff || "—",
      meta: { edit: "text", editValue: (row) => row.orderCutoff, canEdit: () => can("inventory.write"), onEdit: (row, value) => edit(row, { orderCutoff: value }) },
    },
    {
      id: "leadTime",
      header: "Lead Time",
      accessorFn: (vendor) => leadTimeLabel(vendor.leadTimeDays),
      meta: { edit: "number", editValue: (row) => row.leadTimeDays?.toString() ?? "", canEdit: () => can("inventory.write"),
        onEdit: (row, value) => edit(row, { leadTimeDays: value === "" ? null : Number(value) }) },
    },
    // The minimum order and the main contact's phone.
    {
      id: "minOrder",
      header: "Min Order",
      accessorFn: (vendor) => (vendor.minimumOrderCents == null ? "—" : `$${Math.round(vendor.minimumOrderCents / 100)}`),
      meta: { edit: "number", editValue: (row) => (row.minimumOrderCents == null ? "" : String(row.minimumOrderCents / 100)),
        canEdit: () => can("inventory.write"),
        onEdit: (row, value) => edit(row, { minimumOrderCents: value === "" ? null : Math.round(Number(value) * 100) }) },
    },
    {
      id: "phone",
      header: "Phone",
      accessorFn: (vendor) => formatPhone(vendor.contacts?.find((contact) => contact.phone)?.phone) || "—",
      meta: { csv: (row) => row.contacts?.find((contact) => contact.phone)?.phone ?? "", edit: "text", editValue: (row) => row.contacts?.find((contact) => contact.phone)?.phone ?? "",
        editDisplay: (row) => formatPhone(row.contacts?.find((contact) => contact.phone)?.phone) || "—",
        canEdit: (row) => can("inventory.write") && row.contacts !== null,
        onEdit: (row, value) => editPhone(row, value.trim()) },
    },
  ];
  // The preview's order: Vendor, Type, Lead time, Order cutoff,
  // Delivery days, Min order, Phone.
  const order = ["name", "type", "leadTime", "orderCutoff", "deliveryDays", "minOrder", "phone"];
  const keyOf = (column: ColumnDef<Vendor, unknown>) => {
    const named = column as { id?: string; accessorKey?: string };
    return named.id ?? named.accessorKey ?? "";
  };
  columns.sort((a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)));
  return (
    <>
      <InventoryHeading tab="vendors">
        {/* marketing.write adds partner vendors (the form limits the type). */}
        {(can("inventory.write") || can("marketing.write")) && (
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="vendors.vendor-list.new-vendor">New Vendor</T>
          </Button>
        )}
      </InventoryHeading>
      <PageGrid pageKey="vendors.list">
        <Block id="list" name="List" h={24}>
          <FilterBar table="vendors.vendor-list" state={filters}>
            <FilterItem id="search" name="Search">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={searchVendorsPlaceholder} copyId="vendors.vendor-list.search-vendors.placeholder"
              />
            </FilterItem>
            <FilterItem id="types" name="Type">
              <MultiFilter label="Type" options={optionsOf(vendorTypeLabels, vendorTypeSchema.options)} value={types} onChange={setTypes} />
            </FilterItem>
            <FilterItem id="archived" name="Show Archived">
              <label className="checkbox-filter">
                <RoundCheck
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                <T id="vendors.vendor-list.show-archived">Show Archived</T>
              </label>
            </FilterItem>
            <span className="result-count">
              {vendors.hasMore ? <T id="vendors.vendor-list.vendors-2" values={{ dataCount: data.length }}>{"{dataCount}+ vendors"}</T> : <T id="vendors.vendor-list.vendors-3" values={{ dataCount: data.length }}>{"{dataCount} vendors"}</T>}
            </span>
          </FilterBar>
          {vendors.error ? (
            <ErrorText message={vendors.error} />
          ) : (
          <DataTable loading={!vendors.data} search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="vendors.vendor-list"
            data={data}
            columns={columns}
            onRow={(vendor) => navigate(`/vendors/${vendor.id}`)}
            label={<T id="vendors.vendor-list.vendors-4">vendors</T>}
            exportName="vendors"
            exportAll={vendors.loadAll}
            paging={vendors}
          />
          )}
        </Block>
      </PageGrid>
      {create && (
        <VendorForm
          partner={!can("inventory.write")}
          onClose={() => setCreate(false)}
          onSaved={(vendor) => navigate(`/vendors/${vendor.id}`)}
        />
      )}
    </>
  );
}

type Row<T> = T & { key: string };
let nextKey = 0;
const keyed = <T,>(value: T): Row<T> => ({ ...value, key: `row-${nextKey++}` });
const dollars = (cents: number | null) =>
  cents === null ? "" : (cents / 100).toFixed(2);

// There is deliberately no password field: portal passwords stay out of
// Flowbase.
type VendorContactRow = Row<VendorContactInput>;
// A vendor's contacts as inputs: the create drawer and the page's Edit.
// null: hidden from this user, left alone. `field` (the page's
// Edit) marks each input so Save changes can point at it.
function VendorContactRows({
  contacts,
  setContacts,
  field,
}: {
  contacts: VendorContactRow[] | null;
  setContacts: (change: (current: VendorContactRow[] | null) => VendorContactRow[] | null) => void;
  field?: PageEdit<VendorDraft>["field"];
}) {
  const updateContact = (
    key: string,
    field: "name" | "role" | "email" | "phone",
    value: string,
  ) =>
    setContacts((current) =>
      (current ?? []).map((other) =>
        other.key === key ? { ...other, [field]: value } : other,
      ),
    );
  return (
    <>
        {contacts === null ? (
          <p className="muted"><T id="vendors.vendor-form.vendor-contacts-are" values={{ hiddenNote: hiddenNote.toLowerCase() }}>{"Vendor contacts are {hiddenNote}"}</T></p>
        ) : (
          <>
            {contacts.map((contact, index) => (
              <fieldset
                className="form-group"
                key={contact.key}
                aria-label={`Vendor Contact ${index + 1}`}
              >
                <div className="form-grid">
                  {(["name", "role", "email", "phone"] as const).map((key) => (
                    <FormField
                      key={key}
                      label={
                        {
                          name: "Contact Name *",
                          role: "Role",
                          email: "Email",
                          phone: "Phone",
                        }[key]
                      }
                    >
                      <input
                        value={contact[key] ?? ""}
                        {...(key === "name" || key === "email" ? field?.(`contacts.${contact.key}.${key}`, key === "name") : {})}
                        onChange={(e) =>
                          updateContact(contact.key, key, e.target.value)
                        }
                      />
                    </FormField>
                  ))}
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
                  <T id="vendors.vendor-form.remove-contact">Remove Contact</T>
                </Button>
              </fieldset>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setContacts((current) => [
                  ...(current ?? []),
                  keyed({ name: "", role: "", email: "", phone: "" }),
                ])
              }
            >
              <Plus size={14} /><T id="vendors.vendor-form.add-contact">{" Add Contact"}</T>
            </Button>
          </>
        )}
    </>
  );
}

// The vendor page's Edit: every card's stored fields in one draft.
type VendorDraft = {
  name: string;
  type: VendorType;
  portalUrl: string;
  accountNumber: string | null;
  orderCutoff: string;
  deliveryDays: Weekday[];
  minimumOrder: string;
  leadTimeDays: string;
  orderingInstructions: string;
  notes: string;
  contacts: VendorContactRow[] | null;
  // The partner fields.
  handles: VendorHandle[];
  marketingStatus: VendorMarketingStatus;
};
const vendorDraftOf = (vendor: VendorRecord): VendorDraft => ({
  name: vendor.name,
  type: vendor.type,
  portalUrl: vendor.portalUrl,
  accountNumber: vendor.accountNumber,
  orderCutoff: vendor.orderCutoff,
  deliveryDays: vendor.deliveryDays,
  minimumOrder: dollars(vendor.minimumOrderCents),
  leadTimeDays: vendor.leadTimeDays === null ? "" : String(vendor.leadTimeDays),
  orderingInstructions: vendor.orderingInstructions,
  notes: vendor.notes,
  contacts: vendor.contacts?.map((contact) => ({ ...contact, key: contact.id })) ?? null,
  handles: vendor.handles.map((handle) => ({ ...handle })),
  marketingStatus: vendor.marketingStatus,
});
// What Save changes checks, in reading order: the name (the page title), then
// the rail's cards top to bottom (Marketing, Ordering facts, Contacts).
const vendorChecks: EditCheck<VendorDraft>[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => {
    const at = draft.handles.findIndex((handle) => !handle.handle.trim());
    return at >= 0 && { field: `handles.${at}`, message: `Marketing › Handle ${at + 1}: enter the handle or link.` };
  },
  (draft) => {
    const checked = vendorFieldsSchema.shape.portalUrl.safeParse(draft.portalUrl);
    return !checked.success && { field: "portalUrl", message: `Ordering Facts › Vendor Portal: ${checked.error.issues[0]?.message ?? "Enter the portal address, starting with https://."}` };
  },
  (draft) => {
    const amount = Number(draft.minimumOrder);
    return draft.minimumOrder.trim() !== "" && !(Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000) &&
      { field: "minimumOrder", message: "Ordering Facts › Minimum Order: enter an amount from $0 to $1,000,000." };
  },
  (draft) => {
    const days = Number(draft.leadTimeDays);
    return draft.leadTimeDays.trim() !== "" && !(Number.isInteger(days) && days >= 0 && days <= 365) &&
      { field: "leadTimeDays", message: "Ordering Facts › Lead Time: enter whole days from 0 to 365." };
  },
  (draft) => contactsProblem(draft.contacts, { list: "contacts", card: "Contacts", row: "Vendor contact" }),
];
// One request through the vendor's update API.
const saveVendorDraft = (vendor: VendorRecord, draft: VendorDraft) =>
  vendorsApi.update(vendor.id, {
    name: draft.name,
    type: draft.type,
    portalUrl: draft.portalUrl,
    orderCutoff: draft.orderCutoff,
    deliveryDays: weekdaySchema.options.filter((day) => draft.deliveryDays.includes(day)),
    minimumOrderCents: draft.minimumOrder.trim() ? Math.round(Number(draft.minimumOrder) * 100) : null,
    leadTimeDays: draft.leadTimeDays.trim() ? Number(draft.leadTimeDays) : null,
    orderingInstructions: draft.orderingInstructions,
    notes: draft.notes,
    handles: draft.handles,
    marketingStatus: draft.marketingStatus,
    ...(draft.accountNumber !== null && { accountNumber: draft.accountNumber }),
    ...(draft.contacts !== null && {
      contacts: draft.contacts.map(({ id, name, role, email, phone }) => ({ id, name, role, email, phone })),
    }),
  });

export function VendorForm({
  vendor,
  onClose,
  onSaved,
  partner = false,
}: {
  vendor?: VendorRecord;
  onClose: () => void;
  onSaved: (vendor: VendorRecord) => void;
  // Only the partner types (Marketing › Partners' Add partner, and
  // marketing.write without vendors.write).
  partner?: boolean;
}) {
  const shownFacts = useShownFields("vendors.detail", "vendor-facts");
  const [type, setType] = useState<VendorType>(
    vendor?.type ?? (partner ? "photographer" : "food_distributor"),
  );
  // A partner has no ordering, so those fields stay out of the form.
  const partnerType = isPartnerType(type);
  const shows = (field: string) => !partnerType && (!vendor || shownFacts(field));
  const typeOptions = partner ? partnerVendorTypes : vendorTypeSchema.options;
  const [handles, setHandles] = useState<VendorHandle[]>(vendor?.handles.map((handle) => ({ ...handle })) ?? []);
  const [marketingStatus, setMarketingStatus] = useState<VendorMarketingStatus>(vendor?.marketingStatus ?? "potential");
  const [fields, setFields] = useState({
    name: vendor?.name ?? "",
    portalUrl: vendor?.portalUrl ?? "",
    orderCutoff: vendor?.orderCutoff ?? "",
    minimumOrder: dollars(vendor?.minimumOrderCents ?? null),
    leadTimeDays:
      vendor?.leadTimeDays === null || vendor?.leadTimeDays === undefined
        ? ""
        : String(vendor.leadTimeDays),
    orderingInstructions: vendor?.orderingInstructions ?? "",
    notes: vendor?.notes ?? "",
  });
  const [deliveryDays, setDeliveryDays] = useState<Weekday[]>(
    vendor?.deliveryDays ?? [],
  );
  // null: hidden from this user (part-time), so the form leaves them alone.
  const [accountNumber, setAccountNumber] = useState<string | null>(
    vendor ? vendor.accountNumber : "",
  );
  const [contacts, setContacts] = useState<Row<VendorContactInput>[] | null>(
    vendor ? (vendor.contacts?.map(keyed) ?? null) : [],
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof fields) => (value: string) =>
    setFields((current) => ({ ...current, [key]: value }));
  const field = (key: keyof typeof fields, type = "text") => (
    <input
      type={type}
      step={type === "number" ? "any" : undefined}
      value={fields[key]}
      onChange={(e) => set(key)(e.target.value)}
    />
  );
  const required = useRequiredFields({ name: Boolean(fields.name.trim()) });
  const nameMissing = required.shows("name");
  const save = async () => {
    if (!required.attempt()) return document.getElementById("vendor-form-name")?.focus();
    if (contacts?.some((contact) => !contact.name.trim()))
      return setError("Every contact needs a name.");
    if (handles.some((handle) => !handle.handle.trim()))
      return setError("Every handle needs a name or link.");
    const input: VendorInput = {
      name: fields.name,
      type,
      handles,
      marketingStatus,
      portalUrl: fields.portalUrl,
      orderCutoff: fields.orderCutoff,
      deliveryDays: weekdaySchema.options.filter((day) =>
        deliveryDays.includes(day),
      ),
      minimumOrderCents: fields.minimumOrder.trim()
        ? Math.round(Number(fields.minimumOrder) * 100)
        : null,
      leadTimeDays: fields.leadTimeDays.trim()
        ? Number(fields.leadTimeDays)
        : null,
      orderingInstructions: fields.orderingInstructions,
      notes: fields.notes,
      ...(accountNumber !== null && { accountNumber }),
      ...(contacts !== null && {
        contacts: contacts.map(({ id, name, role, email, phone }) => ({
          id,
          name,
          role,
          email,
          phone,
        })),
      }),
    };
    setSaving(true);
    setError("");
    try {
      if (!vendor) {
        const made = await vendorsApi.create(input);
        // New vendor opens the new vendor's page, so the toast has no Open.
        return created({
          lead: <T id="vendors.new-vendor.vendor-created">Vendor created</T>,
          name: made.name,
          id: made.id,
          done: () => { onSaved(made); onClose(); },
        });
      }
      onSaved(await vendorsApi.update(vendor.id, input));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  // New vendor is an add form: Name in the Required box, then Type, the
  // ordering facts, Delivery days, Ordering instructions and Notes, and
  // Contacts last. A partner type has no ordering, so those fields stay out.
  return (
    <FormDrawer
      add={!vendor}
      onClose={onClose}
      title={vendor ? <T id="vendors.vendor-form.edit-vendor">Edit Vendor</T> : <T id="vendors.vendor-form.new-vendor">New Vendor</T>}
      onSubmit={save}
      error={error}
      saving={saving}
      footerNote={vendor ? undefined : <RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={vendor ? <T id="vendors.vendor-form.save-vendor">Save Vendor</T> : <T id="vendors.vendor-form.create-vendor">Create Vendor</T>}
      cancelLabel={<T id="vendors.vendor-form.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <AddField label={<T id="vendors.vendor-form.name">Name</T>} htmlFor="vendor-form-name" required errorId="vendor-form-name-error"
          error={nameMissing ? <T id="vendors.vendor-form.name-missing">Enter the vendor's name.</T> : undefined}>
          <input
            id="vendor-form-name"
            value={fields.name}
            onChange={(e) => set("name")(e.target.value)}
            autoFocus
            aria-required="true"
            aria-invalid={nameMissing || undefined}
            aria-describedby={nameMissing ? "vendor-form-name-error" : undefined}
          />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="vendors.vendor-form.banner">Fill in Name to create the vendor.</T>
      </MissingBanner>}
      <OptionalGroup>
      <FormField label={<T id="vendors.vendor-form.type">Type</T>}>
        <Dropdown
          value={type}
          onChange={(e) => setType(vendorTypeSchema.parse(e.target.value))}
        >
          {typeOptions.map((option) => (
            <option key={option} value={option}>
              {vendorTypeLabels[option]}
            </option>
          ))}
        </Dropdown>
      </FormField>
      {partnerType && (
        <FormField label={<T id="vendors.vendor-form.marketing-status">Status for Marketing</T>}>
          <Dropdown aria-label="Status for Marketing" variant="field" value={marketingStatus}
            options={vendorMarketingStatusSchema.options.map((option) => ({ value: option, label: vendorMarketingStatusLabels[option] }))}
            onValueChange={(next) => setMarketingStatus(vendorMarketingStatusSchema.parse(next))} />
        </FormField>
      )}
      {partnerType && (
        <fieldset className="form-group">
          <legend><T id="vendors.vendor-form.handles">Handles</T></legend>
          <HandleRows handles={handles} onChange={setHandles} />
        </fieldset>
      )}
      <div className="form-grid">
        {shows("portalUrl") && (<FormField label={<T id="vendors.vendor-form.vendor-portal-url">Vendor Portal URL</T>}
          hint={<T id="vendors.vendor-form.portal-passwords">Portal passwords are never stored here.</T>}>
          {field("portalUrl", "url")}
        </FormField>
        )}
        {shows("accountNumber") && (<FormField label={<T id="vendors.vendor-form.account-number">Account Number</T>}>
          {accountNumber === null ? (
            <p className="muted">{hiddenNote}</p>
          ) : (
            <input
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
            />
          )}
        </FormField>
        )}
        {shows("orderCutoff") && <FormField label={<T id="vendors.vendor-form.order-cutoff">Order Cutoff</T>}>{field("orderCutoff")}</FormField>}
        {shows("minimumOrderCents") && (<FormField label={<T id="vendors.vendor-form.minimum-order">Minimum Order ($)</T>}>
          {field("minimumOrder", "number")}
        </FormField>
        )}
        {shows("leadTimeDays") && (<FormField label={<T id="vendors.vendor-form.lead-time-days">Lead Time (Days)</T>}>
          {field("leadTimeDays", "number")}
        </FormField>
        )}
      </div>
      {!partnerType && <fieldset className="form-group">
        <legend><T id="vendors.vendor-form.delivery-days">Delivery Days</T></legend>
        {weekdaySchema.options.map((day) => (
          <label className="checkbox-filter" key={day}>
            <RoundCheck
              checked={deliveryDays.includes(day)}
              onChange={(e) =>
                setDeliveryDays((current) =>
                  e.target.checked
                    ? [...current, day]
                    : current.filter((other) => other !== day),
                )
              }
            />
            <LabelT id="labels.weekday" value={day}>{weekdayLabels[day]}</LabelT>
          </label>
        ))}
      </fieldset>}
      {shows("orderingInstructions") && (<FormField label={<T id="vendors.vendor-form.ordering-instructions">Ordering Instructions</T>}>
        <textarea
          rows={3}
          value={fields.orderingInstructions}
          onChange={(e) => set("orderingInstructions")(e.target.value)}
        />
      </FormField>
      )}
      {(partnerType || shows("notes")) && (<FormField label={<T id="vendors.vendor-form.notes">Notes</T>}>
        <textarea
          rows={2}
          value={fields.notes}
          onChange={(e) => set("notes")(e.target.value)}
        />
      </FormField>
      )}
      <h3 className="form-subheading"><T id="vendors.vendor-form.contacts">Contacts</T></h3>
      <VendorContactRows contacts={contacts} setContacts={setContacts} />
      </OptionalGroup>
    </FormDrawer>
  );
}

export function VendorDetail() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const vendor = useResource(["vendors", id], () => vendorsApi.get(id));
  const [archive, setArchive] = useOpenFor(id);
  // A partner (photographer, videographer, event partner) has a
  // Marketing card and no ordering; marketing.write edits it too.
  const partner = vendor.data ? isPartnerType(vendor.data.type) : false;
  const canWrite = can("inventory.write") || (partner && can("marketing.write"));
  // One Edit for the page (as on the event and client pages): every card's
  // stored fields in one draft, saved through the vendor's own update.
  const edit = usePageEdit({
    record: vendor.data,
    canEdit: canWrite,
    draftOf: vendorDraftOf,
    checks: vendorChecks,
    save: saveVendorDraft,
    load: vendorsApi.get,
    onSaved: vendor.replace,
    what: "vendor",
  });
  const back = (
    <TrailBackLink to="/vendors">
      <T id="vendors.vendor-detail.all-vendors">← All Vendors</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; other errors keep the error line.
  if (vendor.error)
    return <RecordLoadError load={vendor} backTo="/vendors" trail={back}
      title={<T id="vendors.vendor-detail.no-access">You can't open this vendor</T>} />;
  const v = vendor.data;
  if (!v) return <LoadingSkeleton />;
  const { draft, set } = edit;
  // marketing.write alone keeps a partner a partner (as the vendor form does).
  const typeOptions = can("inventory.write") ? vendorTypeSchema.options : partnerVendorTypes;
  const text = (key: "portalUrl" | "orderCutoff" | "orderingInstructions" | "notes", label: string, rows = 0) =>
    draft &&
    (rows ? (
      <textarea aria-label={label} rows={rows} value={draft[key]} onChange={(event) => set(key, event.target.value)} {...edit.field(key)} />
    ) : (
      <input aria-label={label} type={key === "portalUrl" ? "url" : "text"} value={draft[key]} onChange={(event) => set(key, event.target.value)} {...edit.field(key)} />
    ));
  // Each field's input. The name is edited in the page's title.
  const inputs: Partial<Record<string, ReactNode | null>> = draft
    ? {
        name: null,
        type: (
          <Dropdown aria-label="Type" variant="field" value={draft.type}
            options={typeOptions.map((option) => ({ value: option, label: vendorTypeLabels[option] }))}
            onValueChange={(next) => set("type", vendorTypeSchema.parse(next))} />
        ),
        portalUrl: text("portalUrl", "Vendor Portal URL"),
        // Hidden from this user: shown as its note, not editable.
        accountNumber: draft.accountNumber === null ? null : (
          <input aria-label="Account Number" value={draft.accountNumber} onChange={(event) => set("accountNumber", event.target.value)} />
        ),
        orderCutoff: text("orderCutoff", "Order Cutoff"),
        deliveryDays: (
          <span className="info-item-inputs" role="group" aria-label="Delivery Days">
            {weekdaySchema.options.map((day) => (
              <label className="checkbox-filter" key={day}>
                <RoundCheck
                  checked={draft.deliveryDays.includes(day)}
                  onChange={(event) =>
                    set("deliveryDays", event.target.checked ? [...draft.deliveryDays, day] : draft.deliveryDays.filter((other) => other !== day))
                  }
                />
                <LabelT id="labels.weekday" value={day}>{weekdayLabels[day]}</LabelT>
              </label>
            ))}
          </span>
        ),
        minimumOrderCents: (
          <input aria-label="Minimum Order ($)" type="number" step="any" min={0} value={draft.minimumOrder}
            onChange={(event) => set("minimumOrder", event.target.value)} {...edit.field("minimumOrder")} />
        ),
        leadTimeDays: (
          <input aria-label="Lead Time (Days)" type="number" min={0} max={365} value={draft.leadTimeDays}
            onChange={(event) => set("leadTimeDays", event.target.value)} {...edit.field("leadTimeDays")} />
        ),
        orderingInstructions: text("orderingInstructions", "Ordering Instructions", 3),
        notes: text("notes", "Notes", 2),
        marketingStatus: (
          <Dropdown aria-label="Status for Marketing" variant="field" value={draft.marketingStatus}
            options={vendorMarketingStatusSchema.options.map((option) => ({ value: option, label: vendorMarketingStatusLabels[option] }))}
            onValueChange={(next) => set("marketingStatus", vendorMarketingStatusSchema.parse(next))} />
        ),
        updatedAt: null,
      }
    : {};
  // Every field box on the page (Ordering facts, and any "This record" card)
  // edits the same draft.
  const editor = draft ? recordFieldEditor({ source: "vendors", inputs }) : null;
  const factInput = (field: string) => (field in inputs ? (inputs[field] ?? undefined) : undefined);
  const row = v as unknown as Record<string, unknown>;
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="vendors.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft
          ? <RecordTitleInput label="Vendor Name" value={draft.name} onChange={(name) => set("name", name)} {...edit.field("name", true)} />
          : v.name}
        titleAside={<>
          <span className="badge neutral"><LabelT id="labels.vendor-type" value={v.type}>{vendorTypeLabels[v.type]}</LabelT></span>
          {v.archivedAt && <span className="badge error"><T id="vendors.vendor-detail.archived">Archived</T></span>}
        </>}>
        {/* The record header rule: Edit (Cancel and Save changes while
            editing), then More with Archive (Restore once archived). */}
        <RecordHeaderActions
          edit={edit.canEdit && <LayoutItem id="vendors.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
          more={[
            canWrite && (v.archivedAt
              ? { id: "restore", kind: "restore", text: "Restore", label: <T id="vendors.vendor-detail.restore">Restore</T>,
                  onSelect: async () => vendor.replace(await vendorsApi.setArchived(v.id, false)) }
              : { id: "archive", kind: "destructive", text: "Archive", label: <T id="vendors.vendor-detail.archive">Archive</T>,
                  onSelect: () => setArchive(true) }),
          ]} />
      </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="vendors.detail">
        <RecordEditing source="vendors" editor={editor}>
        <PageGrid pageKey="vendors.detail" record={{ source: "vendors", id: v.id, row }}
          columns={{ above: ["at-a-glance"], columns: [["vendor-items"], ["vendor-marketing", "ordering-instructions", "vendor-facts", "vendor-contacts"]], weights: [2, 1] }}>
        <Block id="at-a-glance" name="At a Glance" h={4}>
          <AtAGlance source="vendors" row={row} values={{
            orderCutoff: v.orderCutoff || "—",
            deliveryDays: <DaysText days={v.deliveryDays} />,
            minimumOrderCents: centsLabel(v.minimumOrderCents),
            leadTimeDays: leadTimeLabel(v.leadTimeDays),
          }} />
        </Block>
        {partner && <Block id="vendor-marketing" name="Marketing" w={6} h={8}>
        <Section title={<T id="vendors.vendor-detail.marketing">Marketing</T>}>
          {draft ? (
            <div className="info-grid">
              <InfoItem wide label={<T id="vendors.vendor-form.marketing-status">Status for Marketing</T>} editing input={factInput("marketingStatus")}>
                {vendorMarketingStatusLabels[v.marketingStatus]}
              </InfoItem>
              <InfoItem wide label={<T id="vendors.vendor-form.handles">Handles</T>} editing
                input={<HandleRows handles={draft.handles} field={edit.field} onChange={(handles) => set("handles", handles)} />}>
                <HandleChips handles={v.handles} />
              </InfoItem>
            </div>
          ) : (<>
            <small><T id="vendors.vendor-form.marketing-status">Status for Marketing</T></small>
            <p><span className="badge neutral"><LabelT id="labels.vendor-marketing-status" value={v.marketingStatus}>{vendorMarketingStatusLabels[v.marketingStatus]}</LabelT></span></p>
            <small><T id="vendors.vendor-form.handles">Handles</T></small>
            <HandleChips handles={v.handles} />
          </>)}
        </Section>
        </Block>}
        {!partner && <Block id="ordering-instructions" name="Ordering Instructions" w={6} h={8}>
        <Section title={<T id="vendors.vendor-detail.ordering-instructions">Ordering Instructions</T>}>
          {draft ? (
            <InfoItem wide label={<T id="vendors.vendor-detail.ordering-instructions">Ordering Instructions</T>} editing input={factInput("orderingInstructions")}>{v.orderingInstructions || "—"}</InfoItem>
          ) : (
            <p className="vendor-text">{v.orderingInstructions || "—"}</p>
          )}
        </Section>
        </Block>}
        <Block id="vendor-facts" name={partner ? "Facts" : "Ordering Facts"} w={6} h={16}>
        <FieldCard cardKey="vendor-facts" source="vendors" row={row}
          title={<T id="vendors.vendor-detail.ordering">Ordering Facts</T>}
          fields={["portalUrl", "accountNumber", "orderCutoff", "deliveryDays", "minimumOrderCents", "leadTimeDays", "notes"]}>
        <Section title={<T id="vendors.vendor-detail.ordering">Ordering Facts</T>}>
          {draft ? (
            <div className="info-grid">
              <InfoItem label={<T id="vendors.vendor-form.type">Type</T>} editing input={factInput("type")}>{vendorTypeLabels[v.type]}</InfoItem>
              {!partner && <>
              <InfoItem label={<T id="vendors.vendor-detail.vendor-portal">Vendor Portal</T>} editing input={factInput("portalUrl")}>{v.portalUrl || "—"}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.account-number">Account Number</T>} editing input={factInput("accountNumber")}>
                {v.accountNumber === null ? <span className="muted">{hiddenNote}</span> : v.accountNumber || "—"}
              </InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.order-cutoff">Order Cutoff</T>} editing input={factInput("orderCutoff")}>{v.orderCutoff || "—"}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.minimum-order">Minimum Order</T>} editing input={factInput("minimumOrderCents")}>{centsLabel(v.minimumOrderCents)}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.lead-time">Lead Time</T>} editing input={factInput("leadTimeDays")}>{leadTimeLabel(v.leadTimeDays)}</InfoItem>
              <InfoItem wide label={<T id="vendors.vendor-detail.delivery-days">Delivery Days</T>} editing input={factInput("deliveryDays")}><DaysText days={v.deliveryDays} /></InfoItem>
              </>}
              <InfoItem wide label={<T id="vendors.vendor-detail.notes">Notes</T>} editing input={factInput("notes")}>{v.notes || "—"}</InfoItem>
            </div>
          ) : (<>
          {/* a partner has no ordering facts. */}
          {!partner && <>
          <small><T id="vendors.vendor-detail.vendor-portal">Vendor Portal</T></small>
          <p>
            {v.portalUrl ? (
              <a href={v.portalUrl} target="_blank" rel="noreferrer">
                {v.portalUrl} <ExternalLink size={12} aria-hidden />
              </a>
            ) : (
              "—"
            )}
          </p>
          <small><T id="vendors.vendor-detail.account-number">Account Number</T></small>
          <p>
            {v.accountNumber === null ? (
              <span className="muted">{hiddenNote}</span>
            ) : (
              v.accountNumber || "—"
            )}
          </p>
          {/* what At a glance shows isn't repeated here. */}
          <UnlessInGlance source="vendors" field="orderCutoff"><small><T id="vendors.vendor-detail.order-cutoff">Order Cutoff</T></small>
          <p>{v.orderCutoff || "—"}</p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="deliveryDays"><small><T id="vendors.vendor-detail.delivery-days">Delivery Days</T></small>
          <p><DaysText days={v.deliveryDays} /></p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="minimumOrderCents"><small><T id="vendors.vendor-detail.minimum-order">Minimum Order</T></small>
          <p>{centsLabel(v.minimumOrderCents)}</p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="leadTimeDays"><small><T id="vendors.vendor-detail.lead-time">Lead Time</T></small>
          <p>{leadTimeLabel(v.leadTimeDays)}</p></UnlessInGlance>
          </>}
          <small><T id="vendors.vendor-detail.notes">Notes</T></small>
          <p className="vendor-text">{v.notes || "—"}</p>
          </>)}
        </Section>
        </FieldCard>
        </Block>
        <Block id="vendor-contacts" name="Contacts" w={6} h={10}>
        <Section title={<T id="vendors.vendor-detail.contacts">Contacts</T>}>
          {draft && draft.contacts !== null ? (
            <div className="record-contact-rows">
              <VendorContactRows contacts={draft.contacts} field={edit.field}
                setContacts={(change) => edit.update("contacts", change)} />
            </div>
          ) : v.contacts === null ? (
            <p className="muted"><T id="vendors.vendor-detail.vendor-contacts-are" values={{ hiddenNote: hiddenNote.toLowerCase() }}>{"Vendor contacts are {hiddenNote}"}</T></p>
          ) : v.contacts.length ? (
            v.contacts.map((contact) => (
              <div className="contact-profile" key={contact.id}>
                <div>
                  <strong>{contact.name}</strong>
                  <small className="contact-line">
                    {[contact.role, formatPhone(contact.phone)].filter(Boolean).join(" · ")}
                    {contact.email && <EmailText email={contact.email} />}
                    {!contact.role && !contact.email && !contact.phone && "—"}
                  </small>
                </div>
              </div>
            ))
          ) : (
            <p className="muted"><T id="vendors.vendor-detail.no-contacts-yet">No contacts yet.</T></p>
          )}
        </Section>
        </Block>
        <Block id="vendor-items" name="Items" w={12} h={10}>
      <Section title={<T id="vendors.vendor-detail.items-they-supply">Items</T>}>
        {v.items.length ? (
          <ul className="vendor-items">
            {v.items.map((item) => (
              <li key={item.id}>
                <RecordBubble kind="item" id={item.id}>{item.name}</RecordBubble>
                <small>
                  {item.relation === "sub_rental"
                    ? <T id="vendors.vendor-detail.sub-rental">Sub-rental</T>
                    : item.subtype
                      ? subtypeLabel(item.subtype)
                      : <LabelT id="labels.item-kind" value={item.kind}>{kindLabels[item.kind]}</LabelT>}
                  {item.code && ` · ${item.code}`}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            <T id="vendors.vendor-detail.no-items-yet-pick-this">No items yet. Pick this vendor on an item to list it here.</T>
          </p>
        )}
      </Section>
        </Block>
        </PageGrid>
        </RecordEditing>
      </RecordPageLayout>
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="vendors.vendor-detail.archive-this-vendor">Archive this vendor?</T>}
        onConfirm={async () => {
          await vendorsApi.setArchived(v.id, true);
          setArchive(false);
          navigate("/vendors");
        }}
      >
        <T id="vendors.vendor-detail.will-no-longer-be-offered" values={{ name: v.name }}>{"{name} will no longer be offered for new items. Items already linked keep the link."}</T>
      </ConfirmationDialog>
    </>
  );
}
