import { EmailText, PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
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
} from "../../components/shared";
import { CardEditActions, useRecordEdit } from "../../components/shared/record-edit";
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
// daysLabel on screen, with the weekday names editable (FLOW-257).
const DaysText = ({ days }: { days: Weekday[] }) =>
  days.length ? <>{joined(days.map((day) => <LabelT id="labels.weekday" value={day}>{weekdayLabels[day]}</LabelT>), ", ")}</> : <>—</>;
const leadTimeLabel = (days: number | null) =>
  days === null ? "—" : `${days} day${days === 1 ? "" : "s"}`;
const hiddenNote = "Hidden for your role.";

// Vendor and distributor directory (FLOW-84): distributors, rental vendors and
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
  // FLOW-300: the Phone column edits the main contact's phone: the first contact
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
    // FLOW-369: with no Open column the name opens the record; rename it there.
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
      header: "Delivery days",
      accessorFn: (vendor) => daysLabel(vendor.deliveryDays),
      cell: ({ row }) => <DaysText days={row.original.deliveryDays} />,
      meta: { edit: "select", editMultiple: true, editValue: (row) => row.deliveryDays.join(","),
        canEdit: () => can("inventory.write"),
        editOptions: weekdaySchema.options.map((value) => ({ value, label: weekdayLabels[value] })),
        onEdit: (row, value) => edit(row, { deliveryDays: value ? value.split(",") as Weekday[] : [] }) },
    },
    {
      id: "orderCutoff",
      header: "Order cutoff",
      accessorFn: (vendor) => vendor.orderCutoff || "—",
      meta: { edit: "text", editValue: (row) => row.orderCutoff, canEdit: () => can("inventory.write"), onEdit: (row, value) => edit(row, { orderCutoff: value }) },
    },
    {
      id: "leadTime",
      header: "Lead time",
      accessorFn: (vendor) => leadTimeLabel(vendor.leadTimeDays),
      meta: { edit: "number", editValue: (row) => row.leadTimeDays?.toString() ?? "", canEdit: () => can("inventory.write"),
        onEdit: (row, value) => edit(row, { leadTimeDays: value === "" ? null : Number(value) }) },
    },
    // FLOW-266: the minimum order and the main contact's phone.
    {
      id: "minOrder",
      header: "Min order",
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
  // The preview's order (FLOW-266): Vendor, Type, Lead time, Order cutoff,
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
        {/* FLOW-791: marketing.write adds partner vendors (the form limits the type). */}
        {(can("inventory.write") || can("marketing.write")) && (
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="vendors.vendor-list.new-vendor">New vendor</T>
          </Button>
        )}
      </InventoryHeading>
      <PageGrid pageKey="vendors.list">
        <Block id="list" name="List" h={24}>
          <FilterBar table="vendors.vendor-list" state={filters}>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={searchVendorsPlaceholder} copyId="vendors.vendor-list.search-vendors.placeholder"
            />
            <MultiFilter label="Type" options={optionsOf(vendorTypeLabels, vendorTypeSchema.options)} value={types} onChange={setTypes} />
            <label className="checkbox-filter">
              <RoundCheck
                checked={archived}
                onChange={(e) => setArchived(e.target.checked)}
              />
              <T id="vendors.vendor-list.show-archived">Show archived</T>
            </label>
            <span className="result-count">
              {vendors.hasMore ? <T id="vendors.vendor-list.vendors-2" values={{ dataCount: data.length }}>{"{dataCount}+ vendors"}</T> : <T id="vendors.vendor-list.vendors-3" values={{ dataCount: data.length }}>{"{dataCount} vendors"}</T>}
            </span>
          </FilterBar>
          {vendors.error ? (
            <ErrorText message={vendors.error} />
          ) : vendors.loading && !vendors.data ? (
            <LoadingSkeleton />
          ) : (
          <DataTable search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="vendors.vendor-list"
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

// There is deliberately no password field (AC1): portal passwords stay out of
// Flowbase.
type VendorContactRow = Row<VendorContactInput>;
// A vendor's contacts as inputs: the create drawer and the page's Edit mode
// (FLOW-413). null: hidden from this user, left alone.
function VendorContactRows({
  contacts,
  setContacts,
}: {
  contacts: VendorContactRow[] | null;
  setContacts: (change: (current: VendorContactRow[] | null) => VendorContactRow[] | null) => void;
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
                aria-label={`Vendor contact ${index + 1}`}
              >
                <div className="form-grid">
                  {(["name", "role", "email", "phone"] as const).map((key) => (
                    <FormField
                      key={key}
                      label={
                        {
                          name: "Contact name *",
                          role: "Role",
                          email: "Email",
                          phone: "Phone",
                        }[key]
                      }
                    >
                      <input
                        value={contact[key] ?? ""}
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
                  <T id="vendors.vendor-form.remove-contact">Remove contact</T>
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
              <Plus size={14} /><T id="vendors.vendor-form.add-contact">{" Add contact"}</T>
            </Button>
          </>
        )}
    </>
  );
}

// The vendor page's Edit mode (FLOW-413).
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
  // FLOW-791: the partner fields.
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
const vendorDraftProblem = (draft: VendorDraft) => {
  if (!draft.name.trim()) return "Name is required.";
  if (draft.contacts?.some((contact) => !contact.name.trim())) return "Every contact needs a name.";
  if (draft.handles.some((handle) => !handle.handle.trim())) return "Every handle needs a name or link.";
  return null;
};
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
  // FLOW-791: only the partner types (Marketing › Partners' Add partner, and
  // marketing.write without vendors.write).
  partner?: boolean;
}) {
  const shownFacts = useShownFields("vendors.detail", "vendor-facts");
  const [type, setType] = useState<VendorType>(
    vendor?.type ?? (partner ? "photographer" : "food_distributor"),
  );
  // FLOW-791: a partner has no ordering, so those fields stay out of the form.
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
  const save = async () => {
    if (!fields.name.trim()) return setError("Name is required.");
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
      onSaved(
        vendor
          ? await vendorsApi.update(vendor.id, input)
          : await vendorsApi.create(input),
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
      title={vendor ? <T id="vendors.vendor-form.edit-vendor">Edit vendor</T> : <T id="vendors.vendor-form.new-vendor">New vendor</T>}
      description={<T id="vendors.vendor-form.saved-to-flowbase-portal-passwords">Saved to Flowbase. Portal passwords are never stored here.</T>}
      onSubmit={save}
      error={error}
      saving={saving}
      saveLabel={<T id="vendors.vendor-form.save-vendor">Save vendor</T>}
      cancelLabel={<T id="vendors.vendor-form.cancel">Cancel</T>}
    >
      <FormField label={<T id="vendors.vendor-form.name">Name *</T>}>
        <input
          value={fields.name}
          onChange={(e) => set("name")(e.target.value)}
          autoFocus
        />
      </FormField>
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
      <div className="form-grid">
        {shows("portalUrl") && (<FormField label={<T id="vendors.vendor-form.vendor-portal-url">Vendor portal URL</T>}>
          {field("portalUrl", "url")}
        </FormField>
        )}
        {shows("accountNumber") && (<FormField label={<T id="vendors.vendor-form.account-number">Account number</T>}>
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
        {shows("orderCutoff") && <FormField label={<T id="vendors.vendor-form.order-cutoff">Order cutoff</T>}>{field("orderCutoff")}</FormField>}
        {shows("minimumOrderCents") && (<FormField label={<T id="vendors.vendor-form.minimum-order">Minimum order ($)</T>}>
          {field("minimumOrder", "number")}
        </FormField>
        )}
        {shows("leadTimeDays") && (<FormField label={<T id="vendors.vendor-form.lead-time-days">Lead time (days)</T>}>
          {field("leadTimeDays", "number")}
        </FormField>
        )}
      </div>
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
      {!partnerType && <fieldset className="form-group">
        <legend><T id="vendors.vendor-form.delivery-days">Delivery days</T></legend>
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
      {shows("orderingInstructions") && (<FormField label={<T id="vendors.vendor-form.ordering-instructions">Ordering instructions</T>}>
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
    </FormDrawer>
  );
}

export function VendorDetail() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const vendor = useResource(["vendors", id], () => vendorsApi.get(id));
  const [archive, setArchive] = useOpenFor(id);
  const edit = useRecordEdit({
    record: vendor.data,
    draftOf: vendorDraftOf,
    save: saveVendorDraft,
    load: vendorsApi.get,
    onSaved: vendor.replace,
    what: "vendor",
  });
  const back = (
    <TrailBackLink to="/vendors">
      <T id="vendors.vendor-detail.all-vendors">← All vendors</T>
    </TrailBackLink>
  );
  // FLOW-717: a 403 is the no-access page; other errors keep the error line.
  if (vendor.error)
    return <RecordLoadError load={vendor} backTo="/vendors" trail={back}
      title={<T id="vendors.vendor-detail.no-access">You can't open this vendor</T>} />;
  const v = vendor.data;
  if (!v) return <LoadingSkeleton />;
  const { draft, set, setDraft } = edit;
  // FLOW-791: a partner (photographer, videographer, event partner) has a
  // Marketing card and no ordering; marketing.write edits it too.
  const partner = isPartnerType(v.type);
  const canWrite = can("inventory.write") || (partner && can("marketing.write"));
  const text = (key: "name" | "portalUrl" | "orderCutoff" | "orderingInstructions" | "notes", label: string, rows = 0) =>
    draft &&
    (rows ? (
      <textarea aria-label={label} rows={rows} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
    ) : (
      <input aria-label={label} type={key === "portalUrl" ? "url" : "text"} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
    ));
  const inputs: Partial<Record<string, ReactNode | null>> = draft
    ? {
        name: text("name", "Vendor"),
        type: (
          <Dropdown aria-label="Type" variant="field" value={draft.type}
            options={vendorTypeSchema.options.map((option) => ({ value: option, label: vendorTypeLabels[option] }))}
            onValueChange={(next) => set("type", vendorTypeSchema.parse(next))} />
        ),
        portalUrl: text("portalUrl", "Vendor portal URL"),
        // Hidden from this user: shown as its note, not editable.
        accountNumber: draft.accountNumber === null ? null : (
          <input aria-label="Account number" value={draft.accountNumber} onChange={(event) => set("accountNumber", event.target.value)} />
        ),
        orderCutoff: text("orderCutoff", "Order cutoff"),
        deliveryDays: (
          <span className="info-item-inputs" role="group" aria-label="Delivery days">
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
          <input aria-label="Minimum order ($)" type="number" step="any" value={draft.minimumOrder} onChange={(event) => set("minimumOrder", event.target.value)} />
        ),
        leadTimeDays: (
          <input aria-label="Lead time (days)" type="number" value={draft.leadTimeDays} onChange={(event) => set("leadTimeDays", event.target.value)} />
        ),
        orderingInstructions: text("orderingInstructions", "Ordering instructions", 3),
        notes: text("notes", "Notes", 2),
        marketingStatus: (
          <Dropdown aria-label="Status for Marketing" variant="field" value={draft.marketingStatus}
            options={vendorMarketingStatusSchema.options.map((option) => ({ value: option, label: vendorMarketingStatusLabels[option] }))}
            onValueChange={(next) => set("marketingStatus", vendorMarketingStatusSchema.parse(next))} />
        ),
        updatedAt: null,
      }
    : {};
  // FLOW-607: card edit. Each card's own Edit turns only that card into a
  // form; one draft, saved through the vendor's own update.
  const editor = draft ? recordFieldEditor({ source: "vendors", inputs }) : null;
  const factInput = (field: string) => (field in inputs ? (inputs[field] ?? undefined) : undefined);
  const cardActions = (card: string) => canWrite && (
    <CardEditActions edit={edit} card={card} onSave={() => void edit.submit(vendorDraftProblem)} />
  );
  const row = v as unknown as Record<string, unknown>;
  const editingFacts = Boolean(draft) && edit.editingCard("vendor-facts");
  return (
    <>
      {back}
      <div className="record-heading record-page-heading">
      <PageHeader pageKey="vendors.detail" title={v.name}
        titleAside={<>
          <span className="badge neutral"><LabelT id="labels.vendor-type" value={v.type}>{vendorTypeLabels[v.type]}</LabelT></span>
          {v.archivedAt && <span className="badge error"><T id="vendors.vendor-detail.archived">Archived</T></span>}
        </>}>
        {/* The record header rule: Archive (Restore once archived) under More. */}
        <RecordHeaderActions more={[
          canWrite && !edit.editing && (v.archivedAt
            ? { id: "restore", kind: "restore", text: "Restore", label: <T id="vendors.vendor-detail.restore">Restore</T>,
                onSelect: async () => vendor.replace(await vendorsApi.setArchived(v.id, false)) }
            : { id: "archive", kind: "destructive", text: "Archive", label: <T id="vendors.vendor-detail.archive">Archive</T>,
                onSelect: () => setArchive(true) }),
        ]} />
      </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="vendors.detail">
        <RecordEditing source="vendors" editor={null}>
        <PageGrid pageKey="vendors.detail" record={{ source: "vendors", id: v.id, row }}
          columns={{ above: ["at-a-glance"], columns: [["vendor-items"], ["vendor-marketing", "ordering-instructions", "vendor-facts", "vendor-contacts"]], weights: [2, 1] }}>
        <Block id="at-a-glance" name="At a glance" h={4}>
          <AtAGlance source="vendors" row={row} values={{
            orderCutoff: v.orderCutoff || "—",
            deliveryDays: <DaysText days={v.deliveryDays} />,
            minimumOrderCents: centsLabel(v.minimumOrderCents),
            leadTimeDays: leadTimeLabel(v.leadTimeDays),
          }} />
        </Block>
        {partner && <Block id="vendor-marketing" name="Marketing" w={6} h={8}>
        <RecordEditing source="vendors" editor={draft && edit.editingCard("vendor-marketing") ? editor : null}>
        <Section title={<T id="vendors.vendor-detail.marketing">Marketing</T>} action={cardActions("vendor-marketing")}>
          {draft && edit.editingCard("vendor-marketing") ? (
            <div className="info-grid">
              <InfoItem label={<T id="vendors.vendor-form.marketing-status">Status for Marketing</T>} editing input={factInput("marketingStatus")}>
                {vendorMarketingStatusLabels[v.marketingStatus]}
              </InfoItem>
              <InfoItem wide label={<T id="vendors.vendor-form.handles">Handles</T>} editing
                input={<HandleRows handles={draft.handles} onChange={(handles) => set("handles", handles)} />}>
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
        </RecordEditing>
        </Block>}
        {!partner && <Block id="ordering-instructions" name="Ordering instructions" w={6} h={8}>
        <RecordEditing source="vendors" editor={draft && edit.editingCard("ordering-instructions") ? editor : null}>
        <Section title={<T id="vendors.vendor-detail.ordering-instructions">Ordering instructions</T>} action={cardActions("ordering-instructions")}>
          {draft && edit.editingCard("ordering-instructions") ? (
            <InfoItem wide label={<T id="vendors.vendor-detail.ordering-instructions">Ordering instructions</T>} editing input={factInput("orderingInstructions")}>{v.orderingInstructions || "—"}</InfoItem>
          ) : (
            <p className="vendor-text">{v.orderingInstructions || "—"}</p>
          )}
        </Section>
        </RecordEditing>
        </Block>}
        <Block id="vendor-facts" name={partner ? "Facts" : "Ordering facts"} w={6} h={16}>
        <RecordEditing source="vendors" editor={editingFacts ? editor : null}>
        <FieldCard cardKey="vendor-facts" source="vendors" row={row}
          title={<T id="vendors.vendor-detail.ordering">Ordering facts</T>}
          action={cardActions("vendor-facts")}
          fields={["portalUrl", "accountNumber", "orderCutoff", "deliveryDays", "minimumOrderCents", "leadTimeDays", "notes"]}>
        <Section title={<T id="vendors.vendor-detail.ordering">Ordering facts</T>} action={cardActions("vendor-facts")}>
          {editingFacts ? (
            <div className="info-grid">
              <InfoItem label={<T id="vendors.vendor-form.name">Name *</T>} editing input={factInput("name")}>{v.name}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-form.type">Type</T>} editing input={factInput("type")}>{vendorTypeLabels[v.type]}</InfoItem>
              {!partner && <>
              <InfoItem label={<T id="vendors.vendor-detail.vendor-portal">Vendor portal</T>} editing input={factInput("portalUrl")}>{v.portalUrl || "—"}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.account-number">Account number</T>} editing input={factInput("accountNumber")}>
                {v.accountNumber === null ? <span className="muted">{hiddenNote}</span> : v.accountNumber || "—"}
              </InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.order-cutoff">Order cutoff</T>} editing input={factInput("orderCutoff")}>{v.orderCutoff || "—"}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.minimum-order">Minimum order</T>} editing input={factInput("minimumOrderCents")}>{centsLabel(v.minimumOrderCents)}</InfoItem>
              <InfoItem label={<T id="vendors.vendor-detail.lead-time">Lead time</T>} editing input={factInput("leadTimeDays")}>{leadTimeLabel(v.leadTimeDays)}</InfoItem>
              <InfoItem wide label={<T id="vendors.vendor-detail.delivery-days">Delivery days</T>} editing input={factInput("deliveryDays")}><DaysText days={v.deliveryDays} /></InfoItem>
              </>}
              <InfoItem wide label={<T id="vendors.vendor-detail.notes">Notes</T>} editing input={factInput("notes")}>{v.notes || "—"}</InfoItem>
            </div>
          ) : (<>
          {/* FLOW-791: a partner has no ordering facts. */}
          {!partner && <>
          <small><T id="vendors.vendor-detail.vendor-portal">Vendor portal</T></small>
          <p>
            {v.portalUrl ? (
              <a href={v.portalUrl} target="_blank" rel="noreferrer">
                {v.portalUrl} <ExternalLink size={12} aria-hidden />
              </a>
            ) : (
              "—"
            )}
          </p>
          <small><T id="vendors.vendor-detail.account-number">Account number</T></small>
          <p>
            {v.accountNumber === null ? (
              <span className="muted">{hiddenNote}</span>
            ) : (
              v.accountNumber || "—"
            )}
          </p>
          {/* FLOW-749: what At a glance shows isn't repeated here. */}
          <UnlessInGlance source="vendors" field="orderCutoff"><small><T id="vendors.vendor-detail.order-cutoff">Order cutoff</T></small>
          <p>{v.orderCutoff || "—"}</p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="deliveryDays"><small><T id="vendors.vendor-detail.delivery-days">Delivery days</T></small>
          <p><DaysText days={v.deliveryDays} /></p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="minimumOrderCents"><small><T id="vendors.vendor-detail.minimum-order">Minimum order</T></small>
          <p>{centsLabel(v.minimumOrderCents)}</p></UnlessInGlance>
          <UnlessInGlance source="vendors" field="leadTimeDays"><small><T id="vendors.vendor-detail.lead-time">Lead time</T></small>
          <p>{leadTimeLabel(v.leadTimeDays)}</p></UnlessInGlance>
          </>}
          <small><T id="vendors.vendor-detail.notes">Notes</T></small>
          <p className="vendor-text">{v.notes || "—"}</p>
          </>)}
        </Section>
        </FieldCard>
        </RecordEditing>
        </Block>
        <Block id="vendor-contacts" name="Contacts" w={6} h={10}>
        <Section title={<T id="vendors.vendor-detail.contacts">Contacts</T>} action={v.contacts === null ? undefined : cardActions("vendor-contacts")}>
          {draft && edit.editingCard("vendor-contacts") ? (
            <VendorContactRows contacts={draft.contacts}
              setContacts={(change) => setDraft((current) => (current ? { ...current, contacts: change(current.contacts) } : current))} />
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
