import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { T, LabelT, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useDebounced, usePagedList } from "../../app/paging";
import { Button, DataTable, EmptyState, ErrorText, FilterBar, LoadingSkeleton, RecordBubble, SearchInput } from "../../components/shared";
import { EmailText } from "../../components/shared/email-text";
import { MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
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
const partnerTypeLabels = Object.fromEntries(partnerVendorTypes.map((type) => [type, vendorTypeLabels[type]]));

export function MarketingPartnersTable() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const writer = can("inventory.write") || can("marketing.write");
  const searchPlaceholder = useCopy("marketing-partners.search.placeholder", "Search partners…");
  const [search, setSearch] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [create, setCreate] = useState(false);
  const filters = useFilterSet({ search: [search, setSearch, ""], types: [types, setTypes, []], statuses: [statuses, setStatuses, []] });
  const term = useDebounced(search.trim());
  const partners = usePagedList(
    ["vendors", "partners", types, statuses, term],
    (cursor) => vendorsApi.list({ type: types.length ? types : [...partnerVendorTypes], marketingStatus: statuses, search: term || undefined }, cursor),
  );
  const data = partners.data ?? [];
  const setStatus = async (vendor: Vendor, value: string) => {
    const current = await vendorsApi.get(vendor.id);
    await vendorsApi.update(vendor.id, {
      name: current.name, type: current.type, portalUrl: current.portalUrl,
      orderCutoff: current.orderCutoff, deliveryDays: current.deliveryDays,
      minimumOrderCents: current.minimumOrderCents, leadTimeDays: current.leadTimeDays,
      orderingInstructions: current.orderingInstructions, notes: current.notes,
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
      <FilterBar table="marketing.partners-table" state={filters}
        actions={writer && (
          <Button onClick={() => setCreate(true)}><Plus aria-hidden size={16} /> <T id="marketing-partners.add">Add partner</T></Button>
        )}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="marketing-partners.search.placeholder" />
        <MultiFilter label="Type" options={optionsOf(partnerTypeLabels, partnerVendorTypes)} value={types} onChange={setTypes} />
        <MultiFilter label="Status" options={optionsOf(vendorMarketingStatusLabels, vendorMarketingStatusSchema.options)} value={statuses} onChange={setStatuses} />
        <span className="result-count">
          {partners.hasMore
            ? <T id="marketing-partners.count-more" values={{ count: data.length }}>{"{count}+ partners"}</T>
            : <T id="marketing-partners.count" values={{ count: data.length }}>{"{count} partners"}</T>}
        </span>
      </FilterBar>
      {partners.error ? <ErrorText message={partners.error} />
        : partners.loading && !partners.data ? <LoadingSkeleton />
        : (
          <DataTable search={false} copyKey="marketing.partners-table" data={data} columns={columns}
            rowHref={(vendor) => `/vendors/${vendor.id}`}
            label={<T id="marketing-partners.label">partners</T>}
            exportName="marketing-partners"
            exportAll={partners.loadAll}
            paging={partners}
            empty={<EmptyState
              title={<T id="marketing-partners.empty">No partners yet</T>}
              description={<T id="marketing-partners.empty-hint">Photographers, videographers and event partners added here, or as vendors of those types, are listed on this tab.</T>} />} />
        )}
      {create && (
        <VendorForm partner onClose={() => setCreate(false)}
          onSaved={(vendor) => { partners.reload(); navigate(`/vendors/${vendor.id}`); }} />
      )}
    </>
  );
}
