import { FilterItem } from "../../app/live-edit/layout-row";
import { useState } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Handshake, Plus } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import { T, LabelT, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useDebounced, usePagedList } from "../../app/paging";
import { Button, DataTable, ErrorText, FilterBar, RecordBubble, SearchInput } from "../../components/shared";
import { EmailText } from "../../components/shared/email-text";
import { useFilterSet } from "../../components/filter-row";
import { formatPhone } from "../../../shared/phone";
import {
  partnerVendorTypes,
  vendorMarketingStatusLabels,
  vendorMarketingStatusSchema,
  vendorTypeLabels,
  type Vendor,
} from "../../../shared/vendors";
import { vendorsApi } from "../../services/vendors";
import { VendorForm } from "../inventory/vendors";
import { HandleChips } from "../inventory/vendor-handles";
import "./marketing-lists.css";

// Marketing › Partners: the vendors of the partner types
// (photographers, videographers, event partners) with their handles, contact
// and where Marketing stands with each. A partner is a vendor: its row opens
// the vendor page, and Add partner is the vendor form limited to those types.
// Above the table, one row: the search box (the server searches the whole
// list by name and notes) and Add partner at the right.
export function MarketingPartnersTable() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const writer = can("inventory.write") || can("marketing.write");
  const searchPlaceholder = useCopy("marketing-partners.search.placeholder", "Search partners…");
  const [search, setSearch] = useState("");
  const [create, setCreate] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""] });
  const term = useDebounced(search.trim());
  // Archived partners aren't listed (the vendor list leaves them out).
  const partners = usePagedList(
    ["vendors", "partners", term],
    (cursor) => vendorsApi.list({ type: [...partnerVendorTypes], search: term || undefined }, cursor),
  );
  const data = partners.data ?? [];
  const setStatus = async (vendor: Vendor, value: string) => {
    const current = await vendorsApi.get(vendor.id);
    await vendorsApi.update(vendor.id, {
      name: current.name, type: current.type, portalUrl: current.portalUrl,
      orderCutoff: current.orderCutoff, deliveryDays: current.deliveryDays,
      minimumOrderCents: current.minimumOrderCents, leadTimeDays: current.leadTimeDays,
      orderingInstructions: current.orderingInstructions,
      marketingStatus: vendorMarketingStatusSchema.parse(value),
    });
    partners.reload();
  };
  const email = (vendor: Vendor) => vendor.contacts?.find((contact) => contact.email)?.email ?? "";
  const phone = (vendor: Vendor) => vendor.contacts?.find((contact) => contact.phone)?.phone ?? "";
  const columns: ColumnDef<Vendor, unknown>[] = [
    {
      accessorKey: "name",
      header: "Partner",
      cell: ({ row }) => <RecordBubble kind="vendor" id={row.original.id}>{row.original.name}</RecordBubble>,
    },
    {
      id: "type",
      header: "Type",
      accessorFn: (vendor) => vendorTypeLabels[vendor.type],
      cell: ({ row }) => <LabelT id="labels.vendor-type" value={row.original.type}>{vendorTypeLabels[row.original.type]}</LabelT>,
    },
    {
      id: "handles",
      header: "Handles",
      accessorFn: (vendor) => vendor.handles.map((handle) => handle.handle).join(", "),
      enableSorting: false,
      cell: ({ row }) => <HandleChips handles={row.original.handles} compact />,
    },
    {
      id: "email",
      header: "Email",
      accessorFn: (vendor) => email(vendor),
      cell: ({ row }) => (email(row.original) ? <EmailText email={email(row.original)} /> : "—"),
    },
    {
      id: "phone",
      header: "Phone",
      accessorFn: (vendor) => formatPhone(phone(vendor)) || "—",
      meta: { csv: (row) => phone(row) },
    },
    {
      id: "marketingStatus",
      header: "Status",
      accessorFn: (vendor) => vendorMarketingStatusLabels[vendor.marketingStatus],
      cell: ({ row }) => (
        <span className="badge neutral">
          <LabelT id="labels.vendor-marketing-status" value={row.original.marketingStatus}>{vendorMarketingStatusLabels[row.original.marketingStatus]}</LabelT>
        </span>
      ),
      meta: { edit: "select", canEdit: () => writer,
        editValue: (row) => row.marketingStatus,
        editOptions: vendorMarketingStatusSchema.options.map((value) => ({ value, label: vendorMarketingStatusLabels[value] })),
        onEdit: (row, value) => setStatus(row, value) },
    },
    { accessorKey: "notes", header: "Notes", meta: { longText: "cut" } },
  ];
  return (
    <>
      <FilterBar table="marketing.partners-table" state={filters} views={false}
        actions={writer && (
          <Button onClick={() => setCreate(true)}><Plus aria-hidden size={16} /> <T id="marketing-partners.add">Add Partner</T></Button>
        )}>
        <FilterItem id="search" name="Search">
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="marketing-partners.search.placeholder" />
        </FilterItem>
      </FilterBar>
      {partners.error ? <ErrorText message={partners.error} />
        : (
          <DataTable loading={!partners.data} search={false} copyKey="marketing.partners-table" data={data} columns={columns}
            rowHref={(vendor) => `/vendors/${vendor.id}`}
            label={<T id="marketing-partners.label">partners</T>} labelOne={<T id="marketing-partners.label-one">partner</T>}
            paging={partners}
            empty={{ title: <T id="marketing-partners.empty">No partners yet.</T>, icon: Handshake }} />
        )}
      {create && (
        <VendorForm partner onClose={() => setCreate(false)}
          onSaved={(vendor) => { partners.reload(); navigate(`/vendors/${vendor.id}`); }} />
      )}
    </>
  );
}
