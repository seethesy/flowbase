import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ExternalLink, Plus } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { T, LabelT, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import {
  created,
  AddField, Button, DataTable, EmptyState, ErrorText, FilterBar, FormDrawer, FormField, LoadingSkeleton, MissingBanner, OptionalGroup,
  PickedBubble, RecordBubble, RequiredGroup, RequiredStatus, useRequiredFields,
} from "../../components/shared";
import { Dialog, confirmDialog } from "../../components/shared/dialog";
import { MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { statusPillClass } from "../../components/ui/status-pill";
import { marketingApi } from "../../services/marketing";
import { eventsApi } from "../../services/core";
import { staffApi } from "../../services/staff";
import { EventPicker } from "../events/event-picker";
import { centsLabel } from "../inventory/inventory-labels";
import { formatBusinessDate } from "../../../shared/time";
import type { FlowEvent } from "../../../shared/core-records";
import {
  isOpenOrder,
  marketingOrderStatusLabels,
  marketingOrderStatuses,
  type MarketingOrder,
  type MarketingOrderInput,
  type MarketingOrderStatus,
} from "../../../shared/marketing-orders";
import "./marketing-lists.css";

// Marketing › Orders: UPS orders (prints, signs,
// merch) typed by hand, open ones first. The tracking number links to UPS; the
// person named as Pickup by is told when named and when the order is ready,
// and may mark it Picked up themselves. `?order=<id>` opens one order.

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
// The pill colour of each status (the shared tones in globals.css).
export const orderStatusTone: Record<MarketingOrderStatus, string> = { not_placed: "neutral", placed: "info", ready: "warning", picked_up: "success", canceled: "error" };
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
// People who can be named for a pickup: active, with an account (so they get the notice).
const usePickupPeople = (enabled: boolean) =>
  useResource(["staff", "pickup-people"], async () => (await staffApi.list()).filter((person) => person.active && person.hasAccount), { enabled, reference: true });

export function MarketingOrdersTable() {
  const { can } = usePermissions();
  const writer = can("marketing.write");
  const [params, setParams] = useSearchParams();
  const [statuses, setStatuses] = useState<string[]>([]);
  const [pickupById, setPickupById] = useState("");
  const [eventId, setEventId] = useState("");
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({
    statuses: [statuses, setStatuses, []],
    pickupById: [pickupById, setPickupById, ""],
    eventId: [eventId, setEventId, ""],
    archived: [archived, setArchived, false],
  });
  const orders = useResource(
    ["marketing", "orders", statuses, pickupById, eventId, archived],
    () => marketingApi.orders({ statuses: statuses as MarketingOrderStatus[], pickupById: pickupById || undefined, eventId: eventId || undefined, archived }),
    { keepPrevious: true },
  );
  const people = usePickupPeople(true);
  const [open, setOpen] = useState<MarketingOrder | "new" | null>(null);
  // ?order=<id> opens that order once, even when the filters hide it.
  const wanted = params.get("order");
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    marketingApi.order(wanted).then((order) => { if (live) setOpen(order); }, () => undefined);
    return () => { live = false; };
  }, [wanted]);
  const close = () => {
    setOpen(null);
    if (wanted) {
      const next = new URLSearchParams(params);
      next.delete("order");
      setParams(next, { replace: true });
    }
  };
  const rows = orders.data ?? [];
  // The Event filter offers the events the loaded orders name.
  const eventOptions = [...new Map(rows.filter((order) => order.event).map((order) => [order.event!.id, order.event!.title])).entries()];
  const setStatus = async (order: MarketingOrder, value: string) => {
    await marketingApi.setOrderStatus(order.id, value as MarketingOrderStatus);
    orders.reload();
  };
  const statusOptionsFor = (order: MarketingOrder) =>
    order.canEdit
      ? marketingOrderStatuses.map((value) => ({ value, label: marketingOrderStatusLabels[value] }))
      : [{ value: order.status, label: marketingOrderStatusLabels[order.status] }, { value: "picked_up", label: marketingOrderStatusLabels.picked_up }]
          .filter((option, index, all) => all.findIndex((other) => other.value === option.value) === index);
  const columns: ColumnDef<MarketingOrder, unknown>[] = [
    { accessorKey: "title", header: "What", meta: { longText: "cut" } },
    {
      id: "event",
      header: "Event",
      accessorFn: (order) => order.event?.title ?? "",
      cell: ({ row }) => (row.original.event ? <RecordBubble kind="event" id={row.original.event.id}>{row.original.event.title}</RecordBubble> : "—"),
    },
    {
      id: "placedOn",
      header: "Placed on",
      accessorFn: (order) => order.placedOn ?? "",
      cell: ({ row }) => (row.original.placedOn ? formatBusinessDate(row.original.placedOn) : row.original.placed ? <T id="marketing-orders.placed">Placed</T> : "—"),
      meta: { csv: (row) => row.placedOn ?? "" },
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (order) => marketingOrderStatusLabels[order.status],
      cell: ({ row }) => (
        <span className={statusPillClass(orderStatusTone[row.original.status])} data-open={isOpenOrder(row.original.status) || undefined}>
          <LabelT id="labels.marketing-order-status" value={row.original.status}>{marketingOrderStatusLabels[row.original.status]}</LabelT>
        </span>
      ),
      meta: { edit: "select", canEdit: (row) => row.canEdit || row.canMarkPickedUp,
        editValue: (row) => row.status, editOptions: statusOptionsFor, onEdit: setStatus },
    },
    { id: "pickupBy", header: "Pickup by", accessorFn: (order) => order.pickupBy?.name ?? "", cell: ({ row }) => row.original.pickupBy?.name ?? "—" },
    {
      id: "pickupDate",
      header: "Pickup date",
      accessorFn: (order) => order.pickupDate ?? "",
      cell: ({ row }) => (row.original.pickupDate ? formatBusinessDate(row.original.pickupDate) : "—"),
      meta: { csv: (row) => row.pickupDate ?? "" },
    },
    {
      id: "tracking",
      header: "Tracking",
      accessorFn: (order) => order.trackingNumber,
      cell: ({ row }) => row.original.trackingUrl
        ? <a className="order-tracking" href={row.original.trackingUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>
            {row.original.trackingNumber} <ExternalLink aria-hidden size={11} />
          </a>
        : row.original.trackingNumber || "—",
    },
    { id: "cost", header: "Cost", accessorFn: (order) => (order.costCents === null ? "" : order.costCents / 100), cell: ({ row }) => centsLabel(row.original.costCents), meta: { numeric: true } },
  ];
  return (
    <>
      <FilterBar table="marketing.orders-table" state={filters}
        actions={writer && (
          <Button onClick={() => setOpen("new")}><Plus aria-hidden size={16} /> <T id="marketing-orders.add">New order</T></Button>
        )}>
        <MultiFilter label="Status" options={optionsOf(marketingOrderStatusLabels, marketingOrderStatuses)} value={statuses} onChange={setStatuses} />
        <Dropdown aria-label="Pickup by" variant="pill" value={pickupById} searchable
          options={[{ value: "", label: "Pickup by: anyone", text: "anyone" }, ...(people.data ?? []).map((person) => ({ value: person.id, label: person.name, text: person.name }))]}
          onValueChange={setPickupById} />
        {(eventOptions.length > 0 || eventId) && (
          <Dropdown aria-label="Event" variant="pill" value={eventId} searchable
            options={[{ value: "", label: "Event: any", text: "any" }, ...eventOptions.map(([id, title]) => ({ value: id, label: title, text: title }))]}
            onValueChange={setEventId} />
        )}
        <label className="checkbox-filter">
          <RoundCheck checked={archived} onChange={(event) => setArchived(event.target.checked)} />
          <T id="marketing-orders.show-archived">Show archived</T>
        </label>
        <span className="result-count"><T id="marketing-orders.count" values={{ count: rows.length }}>{"{count} orders"}</T></span>
      </FilterBar>
      {orders.error ? <ErrorText message={orders.error} />
        : !orders.data ? <LoadingSkeleton />
        : (
          <DataTable copyKey="marketing.orders-table" data={rows} columns={columns}
            onRow={(order) => setOpen(order)}
            label={<T id="marketing-orders.label">orders</T>}
            exportName="marketing-orders"
            empty={<EmptyState
              title={<T id="marketing-orders.empty">No orders yet</T>}
              description={<T id="marketing-orders.empty-hint">Add each UPS order here with its tracking number and who picks it up.</T>} />} />
        )}
      {open === "new" && <NewOrderForm onClose={close} onSaved={() => { close(); orders.reload(); }} />}
      {open && open !== "new" && (open.canEdit
        ? <OrderForm order={open} onClose={close} onSaved={() => { close(); orders.reload(); }} />
        : <OrderView order={open} onClose={close} onChanged={(order) => { setOpen(order); orders.reload(); }} />)}
    </>
  );
}

// An order's fields while New order or Edit order is open, and the input
// they save.
function useOrderDraft(order?: MarketingOrder) {
  const [fields, setFields] = useState({
    title: order?.title ?? "",
    orderedFrom: order?.orderedFrom ?? "",
    placedOn: order?.placedOn ?? "",
    trackingNumber: order?.trackingNumber ?? "",
    pickupDate: order?.pickupDate ?? "",
    cost: dollars(order?.costCents ?? null),
    notes: order?.notes ?? "",
  });
  const [status, setStatus] = useState<MarketingOrderStatus>(order?.status ?? "not_placed");
  const [pickupById, setPickupById] = useState(order?.pickupBy?.id ?? "");
  const startEvent = order?.event?.id ?? null;
  const loaded = useResource(["events", "one", startEvent ?? "none"], () => eventsApi.get(startEvent!), { enabled: Boolean(startEvent) });
  const [event, setEvent] = useState<FlowEvent | null | undefined>(undefined);
  const chosenEvent = event === undefined ? (loaded.data ?? null) : event;
  const people = usePickupPeople(true);
  const set = (key: keyof typeof fields) => (value: string) => setFields((current) => ({ ...current, [key]: value }));
  // The input to save, or the reason it can't be.
  const input = (): MarketingOrderInput | string => {
    if (fields.cost.trim() && Number.isNaN(Number(fields.cost))) return "Cost must be a number.";
    return {
      title: fields.title.trim(),
      orderedFrom: fields.orderedFrom.trim(),
      placedOn: fields.placedOn || null,
      placed: Boolean(fields.placedOn) || status !== "not_placed",
      trackingNumber: fields.trackingNumber.trim(),
      status,
      pickupById: pickupById || null,
      pickupDate: fields.pickupDate || null,
      eventId: chosenEvent?.id ?? null,
      costCents: fields.cost.trim() ? Math.round(Number(fields.cost) * 100) : null,
      notes: fields.notes,
    };
  };
  return { fields, set, status, setStatus, pickupById, setPickupById, eventLoading: Boolean(startEvent) && loaded.loading, chosenEvent, setEvent, people, input };
}

const statusOptions = () => marketingOrderStatuses.map((value) => ({ value, label: marketingOrderStatusLabels[value] }));

// New order: What in the Required box; the rest optional, in the order
// they are used, the tracking and pickup notes behind ⓘ.
function NewOrderForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const draft = useOrderDraft();
  const { fields, set } = draft;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const what = useRef<HTMLInputElement>(null);
  const required = useRequiredFields({ title: Boolean(fields.title.trim()) });
  const whatMissing = required.shows("title");
  const titlePlaceholder = useCopy("marketing-orders.form.title.placeholder", "For example, 200 movie night flyers");
  const noOne = useCopy("marketing-orders.form.pickup-by.none", "No one yet");
  const person = draft.people.data?.find((each) => each.id === draft.pickupById);
  const save = async () => {
    if (!required.attempt()) return what.current?.focus();
    const input = draft.input();
    if (typeof input === "string") return setError(input);
    setSaving(true);
    setError("");
    try {
      const order = await marketingApi.createOrder(input);
      return created({
        lead: <T id="marketing-orders.form.order-added">Order added</T>,
        name: order.title,
        href: `/marketing/orders?order=${order.id}`,
        id: order.id,
        done: onSaved,
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer add onClose={onClose}
      title={<T id="marketing-orders.form.add-title">New order</T>}
      wide onSubmit={save} error={error} saving={saving}
      // Nothing red until the first Create order.
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="marketing-orders.form.add">Create order</T>}
      cancelLabel={<T id="marketing-orders.form.cancel">Cancel</T>}>
      <RequiredGroup>
        <AddField label={<T id="marketing-orders.form.what">What</T>} htmlFor="new-order-title" required
          error={whatMissing ? <T id="marketing-orders.form.what-missing">Say what was ordered.</T> : undefined} errorId="new-order-title-error">
          <input id="new-order-title" ref={what} aria-label="What" aria-required="true" placeholder={titlePlaceholder} maxLength={200} value={fields.title} autoFocus
            aria-invalid={whatMissing || undefined} aria-describedby={whatMissing ? "new-order-title-error" : undefined}
            onChange={(e) => set("title")(e.target.value)} />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="marketing-orders.form.banner">Fill in What to create the order.</T>
      </MissingBanner>}
      <OptionalGroup>
        <div className="order-form__grid">
          <AddField label={<T id="marketing-orders.form.ordered-from">Ordered from</T>} htmlFor="new-order-ordered-from">
            <input id="new-order-ordered-from" aria-label="Ordered from" maxLength={200} value={fields.orderedFrom} onChange={(e) => set("orderedFrom")(e.target.value)} />
          </AddField>
          <AddField label={<T id="marketing-orders.form.placed-on">Placed on</T>} htmlFor="new-order-placed-on">
            <input id="new-order-placed-on" type="date" aria-label="Placed on" value={fields.placedOn} onChange={(e) => set("placedOn")(e.target.value)} />
          </AddField>
          <AddField label={<T id="marketing-orders.form.status">Status</T>}>
            <Dropdown aria-label="Status" variant="field" value={draft.status} options={statusOptions()}
              onValueChange={(value) => draft.setStatus(value as MarketingOrderStatus)} />
          </AddField>
        </div>
        <EventPicker optional value={draft.chosenEvent} onChange={draft.setEvent} />
        <div className="order-form__grid">
          <AddField label={<T id="marketing-orders.form.pickup-by">Pickup by</T>}
            hint={<T id="marketing-orders.form.pickup-by-hint">They are told when named, and again when it is ready.</T>}>
            {person
              ? <span className="order-form__picked"><PickedBubble kind="person" id={person.id} onRemove={() => draft.setPickupById("")}>{person.name}</PickedBubble></span>
              : <Dropdown aria-label="Pickup by" variant="field" searchable value={draft.pickupById} placeholder={noOne}
                options={(draft.people.data ?? []).map((each) => ({ value: each.id, label: each.name, text: each.name }))}
                onValueChange={draft.setPickupById} />}
          </AddField>
          <AddField label={<T id="marketing-orders.form.pickup-date">Pickup date</T>} htmlFor="new-order-pickup-date">
            <input id="new-order-pickup-date" type="date" aria-label="Pickup date" value={fields.pickupDate} onChange={(e) => set("pickupDate")(e.target.value)} />
          </AddField>
          <AddField label={<T id="marketing-orders.form.tracking">UPS tracking number</T>} htmlFor="new-order-tracking"
            hint={<T id="marketing-orders.form.tracking-hint">Tracked by hand: paste the UPS tracking number.</T>}>
            <input id="new-order-tracking" aria-label="UPS tracking number" maxLength={60} value={fields.trackingNumber} onChange={(e) => set("trackingNumber")(e.target.value)} />
          </AddField>
          <AddField label={<T id="marketing-orders.form.cost">Cost ($)</T>} htmlFor="new-order-cost">
            <input id="new-order-cost" type="number" step="any" min={0} aria-label="Cost" value={fields.cost} onChange={(e) => set("cost")(e.target.value)} />
          </AddField>
        </div>
        <AddField label={<T id="marketing-orders.form.notes">Notes</T>} htmlFor="new-order-notes">
          <textarea id="new-order-notes" aria-label="Notes" rows={3} maxLength={5000} value={fields.notes} onChange={(e) => set("notes")(e.target.value)} />
        </AddField>
      </OptionalGroup>
    </FormDrawer>
  );
}

// Edit order: a centered card with every field and its hints as text; it
// also archives.
function OrderForm({ order, onClose, onSaved }: { order: MarketingOrder; onClose: () => void; onSaved: () => void }) {
  const draft = useOrderDraft(order);
  const { fields, set } = draft;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const titlePlaceholder = useCopy("marketing-orders.form.title.placeholder", "For example, 200 movie night flyers");
  const noOne = useCopy("marketing-orders.form.pickup-by.none", "No one yet");
  const save = async () => {
    if (!fields.title.trim()) return setError("Say what was ordered.");
    const input = draft.input();
    if (typeof input === "string") return setError(input);
    setSaving(true);
    setError("");
    try {
      await marketingApi.updateOrder(order.id, input);
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };
  const archive = async () => {
    const sure = await confirmDialog({
      title: <T id="marketing-orders.archive.title">Archive this order?</T>,
      body: <T id="marketing-orders.archive.body">It leaves the list; Show archived finds it again.</T>,
      confirmLabel: <T id="marketing-orders.archive.confirm">Archive</T>,
      tone: "danger",
    });
    if (!sure) return;
    setSaving(true);
    try {
      await marketingApi.setOrderArchived(order.id, true);
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
      setSaving(false);
    }
  };
  return (
    <FormDrawer onClose={onClose}
      title={<T id="marketing-orders.form.edit-title">Edit order</T>}
      description={<T id="marketing-orders.form.description">Tracked by hand: paste the UPS tracking number and name who picks it up. They are told when named, and again when it is ready.</T>}
      wide onSubmit={save} error={error} saving={saving}
      before={!order.archivedAt && (
        <Button type="button" variant="destructive-outline" disabled={saving} onClick={() => void archive()}>
          <T id="marketing-orders.form.archive">Archive</T>
        </Button>
      )}
      saveLabel={<T id="marketing-orders.form.save">Save order</T>}
      cancelLabel={<T id="marketing-orders.form.cancel">Cancel</T>}>
      <FormField label={<T id="marketing-orders.form.title">What *</T>}>
        <input aria-label="What" placeholder={titlePlaceholder} maxLength={200} value={fields.title} autoFocus onChange={(e) => set("title")(e.target.value)} />
      </FormField>
      <div className="order-form__grid">
        <FormField label={<T id="marketing-orders.form.ordered-from">Ordered from</T>}>
          <input aria-label="Ordered from" maxLength={200} value={fields.orderedFrom} onChange={(e) => set("orderedFrom")(e.target.value)} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.placed-on">Placed on</T>}>
          <input type="date" aria-label="Placed on" value={fields.placedOn} onChange={(e) => set("placedOn")(e.target.value)} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.status">Status</T>}>
          <Dropdown aria-label="Status" variant="field" value={draft.status} options={statusOptions()}
            onValueChange={(value) => draft.setStatus(value as MarketingOrderStatus)} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.tracking">UPS tracking number</T>}>
          <input aria-label="UPS tracking number" maxLength={60} value={fields.trackingNumber} onChange={(e) => set("trackingNumber")(e.target.value)} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.pickup-by">Pickup by</T>}>
          <Dropdown aria-label="Pickup by" variant="field" searchable value={draft.pickupById} placeholder={noOne}
            options={[{ value: "", label: noOne, text: noOne }, ...(draft.people.data ?? []).map((person) => ({ value: person.id, label: person.name, text: person.name }))]}
            onValueChange={draft.setPickupById} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.pickup-date">Pickup date</T>}>
          <input type="date" aria-label="Pickup date" value={fields.pickupDate} onChange={(e) => set("pickupDate")(e.target.value)} />
        </FormField>
        <FormField label={<T id="marketing-orders.form.cost">Cost ($)</T>}>
          <input type="number" step="any" min={0} aria-label="Cost" value={fields.cost} onChange={(e) => set("cost")(e.target.value)} />
        </FormField>
      </div>
      {draft.eventLoading ? <LoadingSkeleton /> : <EventPicker optional value={draft.chosenEvent} onChange={draft.setEvent} />}
      <FormField label={<T id="marketing-orders.form.notes">Notes</T>}>
        <textarea aria-label="Notes" rows={3} maxLength={5000} value={fields.notes} onChange={(e) => set("notes")(e.target.value)} />
      </FormField>
    </FormDrawer>
  );
}

// What someone without marketing.write sees when they open an order: the
// facts, and Picked up when they are the one picking it up.
function OrderView({ order, onClose, onChanged }: { order: MarketingOrder; onClose: () => void; onChanged: (order: MarketingOrder) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pickedUp = async () => {
    setBusy(true);
    setError("");
    try {
      onChanged(await marketingApi.setOrderStatus(order.id, "picked_up"));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="md" title={order.title}
      actions={<>
        <Button variant="outline" onClick={onClose}><T id="marketing-orders.view.close">Close</T></Button>
        {order.canMarkPickedUp && order.status !== "picked_up" && (
          <Button onClick={() => void pickedUp()} disabled={busy}><T id="marketing-orders.view.picked-up">Picked up</T></Button>
        )}
      </>}>
      <div className="order-view">
        <dl>
          <dt><T id="marketing-orders.form.status">Status</T></dt><dd><LabelT id="labels.marketing-order-status" value={order.status}>{marketingOrderStatusLabels[order.status]}</LabelT></dd>
          <dt><T id="marketing-orders.form.ordered-from">Ordered from</T></dt><dd>{order.orderedFrom || "—"}</dd>
          <dt><T id="marketing-orders.form.placed-on">Placed on</T></dt><dd>{order.placedOn ? formatBusinessDate(order.placedOn) : "—"}</dd>
          <dt><T id="marketing-orders.form.tracking">UPS tracking number</T></dt>
          <dd>{order.trackingUrl ? <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer">{order.trackingNumber} <ExternalLink aria-hidden size={11} /></a> : order.trackingNumber || "—"}</dd>
          <dt><T id="marketing-orders.form.pickup-by">Pickup by</T></dt><dd>{order.pickupBy?.name ?? "—"}</dd>
          <dt><T id="marketing-orders.form.pickup-date">Pickup date</T></dt><dd>{order.pickupDate ? formatBusinessDate(order.pickupDate) : "—"}</dd>
          <dt><T id="marketing-orders.view.event">Event</T></dt><dd>{order.event ? <RecordBubble kind="event" id={order.event.id}>{order.event.title}</RecordBubble> : "—"}</dd>
          <dt><T id="marketing-orders.form.cost">Cost ($)</T></dt><dd>{centsLabel(order.costCents)}</dd>
          <dt><T id="marketing-orders.form.notes">Notes</T></dt><dd>{order.notes || "—"}</dd>
        </dl>
        <ErrorText message={error} />
      </div>
    </Dialog>
  );
}
