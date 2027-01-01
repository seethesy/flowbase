import { Plus } from "lucide-react";
import { useState } from "react";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import { isDeletableList, orderListStatuses, type OrderList, type OrderListStatus } from "../../../shared/order-lists";
import { addLocalDays, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { LabelT, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useDeletable } from "../../app/live-edit/deletable";
import { centsLabel } from "./inventory-labels";
import { useResource } from "../../app/useResource";
import { Button, DataTable, FilterBar, FormDrawer, FormField, ErrorText, ListLimit } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { orderListsApi } from "../../services/order-lists";
import { weekday } from "../events/calendar-entries";
import { FilterItem } from "../../app/live-edit/layout-row";

// The order lists table, shown on the Order tab: every order
// list with its status, dates, events, lines and vendors, and how a list moves
// through its statuses. A list opens at /inventory/orders/<id>, where its lines
// are edited, submitted, approved and received.
const statusLabels: Record<OrderListStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
  ordered: "Ordered",
  partially_received: "Partially Received",
  received: "Received",
  cancelled: "Cancelled",
};
const statusTone: Record<OrderListStatus, string> = {
  draft: "neutral",
  submitted: "purchasing-submitted",
  approved: "success",
  rejected: "error",
  ordered: "warning",
  partially_received: "info",
  received: "purchasing-received",
  cancelled: "purchasing-cancelled",
};
// The usual path, as the strip above the table shows it.
const flow: OrderListStatus[] = ["draft", "submitted", "approved", "ordered", "partially_received", "received"];

function OrderListStatusPill({ status }: { status: OrderListStatus }) {
  return (
    <span className={`status-pill status-pill--${statusTone[status]}`}>
      <LabelT id="labels.order-list-status" value={status}>{statusLabels[status]}</LabelT>
    </span>
  );
}

// "Dec 7 – Dec 21", month and day without the year.
export const shortDate = (date: string) => formatBusinessDate(date).replace(/, \d{4}$/, "");
export const listDates = (list: Pick<OrderList, "from" | "to">) =>
  list.from === list.to ? shortDate(list.from) : `${shortDate(list.from)} – ${shortDate(list.to)}`;
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

export const OrderListsLimit = ({ more }: { more: boolean | undefined }) => (
  <ListLimit more={more}><T id="purchasing.page.limit">Only the 100 newest order lists are listed.</T></ListLimit>
);

export function OrderListsTable() {
  const navigate = useNavigate();
  const lists = useResource(["order-lists"], orderListsApi.list);
  const [status, setStatus] = useState<OrderListStatus[]>([]);
  const filters = useFilterSet({ status: [status, setStatus, []] });
  const { can } = usePermissions();
  const canEdit = can("order_lists.write");
  const deletable = useDeletable("order_list", lists.reload);
  const rows = (lists.data?.rows ?? []).filter((list) => !status.length || status.includes(list.status));
  const columns: ColumnDef<OrderList, unknown>[] = [
    {
      id: "status",
      header: "Status",
      accessorFn: (list) => statusLabels[list.status],
      cell: ({ row }) => <OrderListStatusPill status={row.original.status} />,
    },
    { id: "dates", header: "Dates", accessorFn: (list) => list.from, cell: ({ row }) => listDates(row.original) },
    { id: "events", header: "Events", accessorFn: (list) => unique(list.lines.flatMap((line) => line.eventTitles)).join(", ") || "—" },
    { id: "lines", header: "Lines", accessorFn: (list) => list.lines.length },
    { id: "vendors", header: "Vendors", accessorFn: (list) => unique(list.lines.map((line) => line.vendorName)).length },
    // The estimated cost, its notes (edited in place) and who made it.
    {
      id: "est-total",
      header: "Est. Total",
      accessorFn: (list) => list.estTotalCents,
      cell: ({ row }) => centsLabel(row.original.estTotalCents),
      meta: { fieldGroup: "internal_cost" },
    },
    {
      id: "notes",
      header: "Notes",
      accessorFn: (list) => list.notes,
      meta: { edit: "text", canEdit: () => canEdit,
        onEdit: async (list, value) => { await orderListsApi.setNotes(list.id, value); lists.reload(); } },
    },
    { id: "created-by", header: "Created By", accessorFn: (list) => list.createdBy?.name || "—" },
    {
      id: "updated",
      header: "Updated",
      accessorFn: (list) => list.updatedAt,
      cell: ({ row }) => weekday(utcToBusinessTime(new Date(row.original.updatedAt)).date),
    },
  ];
  return (
    <>
          <div className="section-heading" id="order-lists">
            <h2><T id="purchasing.page.order-lists">Order Lists</T></h2>
          </div>
          <FilterBar state={filters} actionsOf="purchasing.table">
            <FilterItem id="purchasing.status" name="Status" keys={["status"]}><MultiFilter
              label="Status"
              value={status}
              options={orderListStatuses.map((value) => ({
                value,
                label: <LabelT id="labels.order-list-status" value={value}>{statusLabels[value]}</LabelT>,
                text: statusLabels[value],
              }))}
              onChange={(next) => setStatus(next as OrderListStatus[])}
            /></FilterItem>
          </FilterBar>
          <p className="inventory-flow">
            <T id="purchasing.page.how-an-order-list-moves">How an order list moves:</T>
            {flow.map((value, index) => (
              <span key={value}>
                {index > 0 && "→ "}
                <OrderListStatusPill status={value} />
              </span>
            ))}
          </p>
          {lists.error ? (
            <ErrorText message={lists.error} />
          ) : (
            <DataTable loading={!lists.data}
              copyKey="purchasing.table"
              selection={{ rowId: (list) => list.id, ...deletable }}
              data={rows}
              columns={columns}
              onRow={(list) => navigate(`/inventory/orders/${list.id}`)}
              label={<T id="purchasing.table.order-lists">order lists</T>} labelOne={<T id="purchasing.table.order-lists-one">order list</T>}
              exportName="order-lists"
            />
          )}
          <OrderListsLimit more={lists.data?.more} />
          {lists.data?.rows.some((list) => !isDeletableList(list.status)) && deletable.onDelete && (
            <p className="table-hint">
              <T id="purchasing.page.delete-rule">Only Draft, Rejected and Cancelled lists can be deleted.</T>
            </p>
          )}
    </>
  );
}

// The Order tab's "+ New order list" (in the page header), opening
// the date drawer; the built list opens for editing.
export function NewOrderListButton() {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <Button data-guide="inventory.new-order-list" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /><T id="purchasing.page.new-order-list">New Order List</T></Button>
      {creating && <NewOrderList onClose={() => setCreating(false)} onCreated={(list) => { setCreating(false); navigate(`/inventory/orders/${list.id}`); }} />}
    </>
  );
}

// "+ New order list": a date range; the list is built from the events and low
// stock in it, or starts empty, and opens for editing.
function NewOrderList({ onClose, onCreated }: { onClose: () => void; onCreated: (list: OrderList) => void }) {
  const today = utcToBusinessTime(new Date()).date;
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addLocalDays(today, 30));
  const [start, setStart] = useState<"suggested" | "empty">("suggested");
  const suggestedLabel = useCopy("purchasing.new-order-list.start-suggested", "Suggested Items");
  const emptyLabel = useCopy("purchasing.new-order-list.start-empty", "Empty List");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const create = async () => {
    setError("");
    setSaving(true);
    try { onCreated(await orderListsApi.create(from, to, start === "empty")); }
    catch (cause) { setError((cause as Error).message); }
    finally { setSaving(false); }
  };
  return (
    <FormDrawer onClose={onClose} title={<T id="purchasing.new-order-list.new-order-list">New Order List</T>}
      description={start === "empty"
        ? <T id="purchasing.new-order-list.starts-empty">Starts with no items. Add Items on the list fills it.</T>
        : <T id="purchasing.new-order-list.built-from-the-events">Built from the events and low stock in these dates.</T>}
      noValidate={false} onSubmit={create} error={error} saving={saving}
      saveLabel={<T id="purchasing.new-order-list.build-list">Build List</T>}
      cancelLabel={<T id="purchasing.new-order-list.cancel">Cancel</T>}>
      <FormField label={<T id="purchasing.new-order-list.from">From</T>}>
        <input aria-label="From" type="date" required value={from} onChange={(event) => setFrom(event.target.value)} />
      </FormField>
      <FormField label={<T id="purchasing.new-order-list.to">To</T>}>
        <input aria-label="To" type="date" required value={to} onChange={(event) => setTo(event.target.value)} />
      </FormField>
      <div className="form-field">
        <span><T id="purchasing.new-order-list.start-with">Start With</T></span>
        <SegmentedControl quiet label="Start With" value={start} onChange={setStart}
          options={[{ value: "suggested", label: suggestedLabel }, { value: "empty", label: emptyLabel }]} />
      </div>
    </FormDrawer>
  );
}
