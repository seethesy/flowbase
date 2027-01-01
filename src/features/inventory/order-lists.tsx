import { Plus, ShoppingCart } from "lucide-react";
import { TrailBackLink } from "../../app/navigation-trail";
import { useCallback, useState } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, DetailDrawer, EmptyState, LoadingSkeleton, PageHeader, ErrorText, Section } from "../../components/shared";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { EditingMark, PageEditActions, RecordTitleInput, usePageEdit, type EditCheck, type PageEdit } from "../../components/shared/page-edit";
import { confirmDialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { GlanceTiles, RecordPageLayout } from "../../app/live-edit/record-page";
import { orderListsApi } from "../../services/order-lists";
import { vendorsApi } from "../../services/vendors";
import { allPages } from "../../services/core";
import type { InventoryList } from "../../../shared/inventory";
import { isPartnerType } from "../../../shared/vendors";
import { labelFromKey } from "../../../shared/start-case";
import { datesOutOfOrder, isPlaced, listDates, mergeOrderLines, monthDay, ORDER_LIST_TITLE_MAX, orderListName, outstanding, unassignedVendor,
  type OrderLine, type OrderList, type OrderListUpdate, type SuggestedChange, type VendorOrder } from "../../../shared/order-lists";
import { canSeeField } from "../../../shared/visibility";
import { utcToBusinessTime, addLocalDays, formatBusinessDate } from "../../../shared/time";
import { contentHeight } from "../../../shared/page-layout-defaults";
import "./order-lists.css";
import { RoundCheck } from "../../components/ui/round-check";
import { Plural, T, useCopy } from "../../app/copy";
import { useWholeList } from "../../app/paging";
import { EditBox } from "../common/record-boxes";
import { OrderListsLimit } from "./purchasing";
import { ReorderTable } from "./inventory-order";
import { LineReason } from "./order-line-reason";
import { exportOrderList } from "./order-list-export";
import { OrderListHistory } from "./order-list-history";
import { UpdateSuggestions } from "./order-list-suggestions";

export function OrderLists() {
  const navigate = useNavigate();
  const lists = useResource(["order-lists"], orderListsApi.list);
  const today = utcToBusinessTime(new Date()).date;
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addLocalDays(today, 30));
  const [error, setError] = useState("");
  const create = async () => {
    setError("");
    try { const list = await orderListsApi.create(from, to); navigate(`/inventory/orders/${list.id}`); }
    catch (cause) { setError((cause as Error).message); }
  };
  return <>
    <PageHeader pageKey="inventory.order-lists" title={<T id="order-lists.order-lists.order-lists">Order Lists</T>} subtitle={<T id="order-lists.order-lists.build-a-shopping-list-from">Build a shopping list from event shortages and low stock.</T>} />
    <ErrorText message={error} />
    <PageGrid pageKey="inventory.order-lists">
    <Block id="builder" name="Build a List" h={3}>
    <div className="order-list-builder">
      <label><T id="order-lists.order-lists.from">{"From "}</T><input aria-label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><T id="order-lists.order-lists.to">{"To "}</T><input aria-label="To" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <Button onClick={() => void create()}><T id="order-lists.order-lists.build-list">Build List</T></Button>
    </div>
    </Block>
    <Block id="lists" name="Order Lists" h={16}>
    {lists.error ? <ErrorText message={lists.error} /> : lists.loading && !lists.data ? <LoadingSkeleton /> :
      <ul>{lists.data?.rows.map((list) => <li key={list.id}><Link to={`/inventory/orders/${list.id}`}>
        <Plural id="order-lists.order-lists.lines" count={list.lines.length} values={{ from: monthDay(list.from), to: monthDay(list.to), statusLabel: statusLabel(list.status) }} one="{from} – {to} · {statusLabel} · {count} line" other="{from} – {to} · {statusLabel} · {count} lines" />
      </Link></li>)}</ul>}
    <OrderListsLimit more={lists.data?.more} />
    </Block>
    </PageGrid>
  </>;
}

// Statuses as labels ("Partially Received").
const statusLabel = labelFromKey;
const dollars = (cents: number | null) => cents === null ? "—" : `$${(cents / 100).toFixed(2)}`;
const toCents = (value: string) => value.trim() === "" ? null : Math.round(Number(value) * 100);

// The order list page's Edit: its title, its dates and its lines, each quantity
// as typed.
type OrderLineDraft = Omit<OrderLine, "quantity"> & { quantity: string };
type OrderListDraft = Pick<OrderList, "title" | "from" | "to"> & { lines: OrderLineDraft[] };
const lineDraftOf = (line: OrderLine): OrderLineDraft => ({ ...line, quantity: String(line.quantity) });
const lineOf = (line: OrderLineDraft): OrderLine => ({ ...line, quantity: Number(line.quantity) });
const orderListDraftOf = (list: OrderList): OrderListDraft =>
  ({ title: list.title, from: list.from, to: list.to, lines: list.lines.map(lineDraftOf) });
const vendorGroups = (lines: readonly { vendorName: string }[]) => [...new Set(lines.map((line) => line.vendorName))].sort();
// What stops the dates from being saved, and which box it is about.
const datesProblem: EditCheck<OrderListDraft> = (draft) =>
  !draft.from ? { field: "from", message: "Enter a start date." }
    : !draft.to ? { field: "to", message: "Enter an end date." }
      : draft.from > draft.to && { field: "to", message: datesOutOfOrder };
// What Save changes checks: the dates, then each line's quantity, vendor card by
// vendor card.
const orderListChecks: EditCheck<OrderListDraft>[] = [
  datesProblem,
  (draft) => {
    const line = vendorGroups(draft.lines)
      .flatMap((vendor) => draft.lines.filter((row) => row.vendorName === vendor))
      .find((row) => row.quantity.trim() === "" || !(Number(row.quantity) >= 0) || !Number.isFinite(Number(row.quantity)));
    return line && { field: `lines.${line.itemId}.quantity`, message: `${line.vendorName} › ${line.itemName}: enter a purchase quantity of 0 or more.` };
  },
];
// One request with only what changed: the lines send an approved list back to
// draft, so they go along only when one of them changed.
const saveOrderListDraft = async (list: OrderList, draft: OrderListDraft) => {
  const was = orderListDraftOf(list);
  const change: OrderListUpdate = {
    ...(draft.title.trim() !== was.title && { title: draft.title.trim() }),
    ...(draft.from !== was.from && { from: draft.from }),
    ...(draft.to !== was.to && { to: draft.to }),
    ...(JSON.stringify(draft.lines) !== JSON.stringify(was.lines) && { lines: draft.lines.map(lineOf) }),
  };
  return Object.keys(change).length ? orderListsApi.update(list.id, change) : list;
};

// The Dates tile's boxes in Edit. What the last save refused stays under its box
// until it is put right.
function DateBoxes({ edit, draft }: { edit: Pick<PageEdit<OrderListDraft>, "problem" | "set">; draft: OrderListDraft }) {
  const found = datesProblem(draft);
  const error = (field: "from" | "to") => found && found.field === field && edit.problem?.field === field ? found.message : undefined;
  return (["from", "to"] as const).map((field) => (
    <EditBox key={field} field={field} error={error(field)}
      label={field === "from" ? <T id="order-lists.glance.from">From</T> : <T id="order-lists.glance.to">To</T>}>
      <input aria-label={field === "from" ? "From" : "To"} type="date" required aria-invalid={error(field) ? true : undefined}
        value={draft[field]} onChange={(event) => edit.set(field, event.target.value)} />
    </EditBox>
  ));
}

export function OrderListDetail() {
  const { id = "" } = useParams();
  const { actor, can } = usePermissions();
  const list = useResource(["order-list", id], () => orderListsApi.get(id));
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [adding, setAdding] = useState(false);
  // The Add Items tables with quantities typed but not added: closing asks first.
  const [typedIn, setTypedIn] = useState<Partial<Record<InventoryList, boolean>>>({});
  const noteTyped = useCallback((list: InventoryList, typed: boolean) => setTypedIn((current) => ({ ...current, [list]: typed })), []);
  const [suggesting, setSuggesting] = useState(false);
  const changes = useWholeList(["order-list", id, "history"], (cursor) => orderListsApi.history(id, cursor));
  const data = list.data;
  // A list can be changed until it is submitted, and again once rejected or
  // approved (saving an approved list sends it back to draft), never once
  // orders are recorded against it.
  const changeable = data ? (!isPlaced(data.status) || data.status === "approved") && data.status !== "submitted" : false;
  // One Edit for the page: the title, the dates, the Items rows (quantity,
  // vendor, note, remove) and Add items in one draft, saved through the list's
  // update.
  const edit = usePageEdit({
    record: data,
    canEdit: changeable && can("order_lists.write"),
    draftOf: orderListDraftOf,
    checks: orderListChecks,
    save: saveOrderListDraft,
    load: orderListsApi.get,
    onSaved: (saved) => { list.replace(saved); changes.reload(); },
    what: "order list",
  });
  // The vendors a line can move to, loaded once Edit starts.
  const vendors = useResource(["vendors", "options"], () => allPages((cursor) => vendorsApi.list({}, cursor)),
    { reference: true, enabled: edit.editing });
  if (list.error) return <ErrorText message={list.error} />;
  if (!data) return <LoadingSkeleton />;
  const { draft } = edit;
  const lines: (OrderLine | OrderLineDraft)[] = draft?.lines ?? data.lines;
  const placed = isPlaced(data.status);
  const showCosts = actor !== null && canSeeField(actor, "internal_cost");
  const cancellable = can("order_lists.approve") && ["approved", "ordered"].includes(data.status);
  // A draft list takes any item that can be ordered from its own Add items.
  const canAdd = edit.canEdit && data.status === "draft";
  const cancelList = async () => {
    setError(""); setMessage("");
    try { list.replace(await orderListsApi.cancel(id)); setMessage("List cancelled."); }
    catch (cause) { setError((cause as Error).message); }
  };
  const groups = vendorGroups(lines);
  const setLine = (itemId: string, values: Partial<OrderLineDraft>) =>
    edit.update("lines", (current) => current.map((line) => line.itemId === itemId ? { ...line, ...values } : line));
  // Add items starts Edit first, so the added lines join the unsaved page.
  const pick = (added: OrderLine[]) => edit.update("lines", (current) => mergeOrderLines(current, added.map(lineDraftOf)));
  // Update Suggestions puts what its preview showed onto the unsaved page.
  const applySuggestions = (suggested: SuggestedChange[]) => {
    const changed = new Map(suggested.map(({ line }) => [line.itemId, lineDraftOf(line)]));
    edit.update("lines", (current) => [...current.map((line) => changed.get(line.itemId) ?? line),
      ...suggested.filter(({ was }) => was === null).map(({ line }) => lineDraftOf(line))]);
    setMessage("The suggestions are on the page. Save Changes keeps them.");
  };
  const openAdding = () => {
    if (!edit.editing) edit.start();
    setAdding(true);
  };
  const submitList = async () => {
    setError(""); setMessage("");
    try {
      list.replace(await orderListsApi.submit(id));
      setMessage("Submitted for Admin approval.");
    } catch (cause) { setError((cause as Error).message); }
  };
  // Submit for approval sends the saved list: unsaved changes are saved first
  // (after asking), never dropped or sent behind the person's back.
  const submit = async () => {
    if (edit.editing && edit.dirty) {
      const save = await confirmDialog({
        title: <T id="order-lists.submit-unsaved.title">Save your changes first?</T>,
        body: <T id="order-lists.submit-unsaved.body">Submit for Approval sends the saved list. Save your changes, then submit it.</T>,
        confirmLabel: <T id="order-lists.submit-unsaved.save-and-submit">Save and Submit</T>,
        cancelLabel: <T id="order-lists.submit-unsaved.keep-editing">Keep Editing</T>,
      });
      if (!save || !(await edit.submit())) return;
    } else if (edit.editing) await edit.cancel();
    await submitList();
  };
  // A line's vendor in Edit: a vendor from the directory (not a partner), or
  // none, which keeps the name the line was built with when it had no vendor.
  const original = (itemId: string) => data.lines.find((line) => line.itemId === itemId);
  const looseName = (line: OrderLineDraft) => {
    const before = original(line.itemId);
    return line.vendorId === null ? line.vendorName : before && before.vendorId === null ? before.vendorName : unassignedVendor;
  };
  const vendorChoices = (line: OrderLineDraft) => {
    const listed = (vendors.data ?? []).filter((vendor) => !isPartnerType(vendor.type) && (!vendor.archivedAt || vendor.id === line.vendorId));
    const own = line.vendorId && !listed.some((vendor) => vendor.id === line.vendorId) ? [{ value: line.vendorId, label: line.vendorName }] : [];
    return [{ value: "", label: looseName(line) }, ...own, ...listed.map((vendor) => ({ value: vendor.id, label: vendor.name }))];
  };
  const chooseVendor = (line: OrderLineDraft, vendorId: string) => {
    if (!vendorId) {
      const before = original(line.itemId);
      return setLine(line.itemId, { vendorId: null, vendorName: looseName(line),
        orderingInstructions: line.vendorId === null ? line.orderingInstructions : before?.vendorId === null ? before.orderingInstructions : "" });
    }
    const vendor = vendors.data?.find((other) => other.id === vendorId);
    if (vendor) setLine(line.itemId, { vendorId: vendor.id, vendorName: vendor.name, orderingInstructions: vendor.orderingInstructions });
  };
  const itemActions = (variant: "default" | "outline") => (canAdd || draft) && (
    <p className="order-list-actions">
      {canAdd && <Button variant={variant} onClick={openAdding}><Plus size={16} aria-hidden="true" /><T id="order-lists.items.add-items">Add Items</T></Button>}
      {draft && <Button variant="outline" disabled={Boolean(datesProblem(draft))} onClick={() => setSuggesting(true)}><T id="order-lists.items.update-suggestions">Update Suggestions</T></Button>}
    </p>
  );
  return <div className="order-list-page">
    <TrailBackLink to="/inventory/order"><T id="order-lists.order-list-detail.order-lists">← Order Lists</T></TrailBackLink>
    <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
    <PageHeader pageKey="inventory.order-detail" eyebrowAside={<EditingMark edit={edit} />}
      title={draft
        ? <RecordTitleInput label="Title" value={draft.title} maxLength={ORDER_LIST_TITLE_MAX} placeholder={orderListName(data.title ? { ...data, title: "" } : data)}
          onChange={(title) => edit.set("title", title)} {...edit.field("title")} />
        : orderListName(data)}
      titleAside={!draft && data.title ? <span className="muted">{listDates(data)}</span> : undefined}
      subtitle={<Plural id="order-lists.order-list-detail.lines" count={lines.length} values={{ statusLabel: statusLabel(data.status), linesCount: lines.length }} one="{statusLabel} · {linesCount} line" other="{statusLabel} · {linesCount} lines" />}>
      {/* The record header rule: Submit for approval as the main action, Edit
          (Cancel and Save changes while editing), and More (Print list and
          Export CSV, then Cancel list last). */}
      <RecordHeaderActions
        main={edit.canEdit && data.status !== "approved" && <Button disabled={edit.saving} onClick={() => void submit()}><T id="order-lists.order-list-detail.submit-for-approval">Submit for Approval</T></Button>}
        edit={edit.canEdit && <LayoutItem id="inventory.order-detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
        more={[
          { id: "print", text: "Print List", label: <T id="order-lists.order-list-detail.print-list">Print List</T>, onSelect: () => window.print() },
          data.lines.length > 0 && { id: "export", text: "Export CSV", label: <T id="order-lists.order-list-detail.export-csv">Export CSV</T>, onSelect: () => exportOrderList(data) },
          cancellable && { id: "cancel", kind: "destructive", text: "Cancel List", label: <T id="order-lists.order-list-detail.cancel-list">Cancel List</T>,
            onSelect: () => void cancelList() },
        ]}
      />
    </PageHeader>
    </div>
    <ErrorText message={error || edit.error} />
    {message && <p role="status">{message}</p>}
    {/* Option A. The glance, one card per vendor in the wide column (as far
        apart as the page's cards), Approval and History in the rail. */}
    <RecordPageLayout pageKey="inventory.order-detail">
    <PageGrid pageKey="inventory.order-detail"
      columns={{ above: ["at-a-glance"], columns: [["vendors"], ["approval", "history"]], weights: [2, 1] }}>
    <Block id="at-a-glance" name="At a Glance" h={4}>
      <GlanceTiles editing={edit.editing} tiles={[
        { key: "status", label: <T id="order-lists.glance.status">Status</T>, value: <span className="status-pill">{statusLabel(data.status)}</span> },
        { key: "dates", label: <T id="order-lists.glance.dates">Dates</T>, value: <T id="order-lists.glance.date-range" values={{ from: formatBusinessDate(data.from), to: formatBusinessDate(data.to) }}>{"{from} – {to}"}</T>,
          boxes: draft && <DateBoxes edit={edit} draft={draft} /> },
        { key: "lines", label: <T id="order-lists.glance.lines">Lines</T>, value: lines.length },
        { key: "vendors", label: <T id="order-lists.glance.vendors">Vendors</T>, value: groups.length },
        ...(data.estTotalCents === null ? [] : [{ key: "estimate", label: <T id="order-lists.glance.estimate">Estimated Total</T>, value: dollars(data.estTotalCents) }]),
      ]} />
    </Block>
    <Block id="vendors" name="Vendor Orders" h={contentHeight}>
    <div className="order-vendors">
    {!lines.length ? (
      <Section title={<T id="order-lists.items.title">Items</T>}>
        <EmptyState icon={ShoppingCart} title={<T id="order-lists.items.empty">No items on this list yet</T>} />
        {itemActions("default")}
        <p className="muted"><T id="order-lists.items.vendor-summary">Vendor totals show once items are added.</T></p>
      </Section>
    ) : itemActions("outline")}
    {groups.map((vendor) => <div key={vendor} className="order-vendor"><Section title={vendor}>
      <p>{lines.find((line) => line.vendorName === vendor)?.orderingInstructions || <T id="order-lists.order-list-detail.no-ordering-instructions-provided">No ordering instructions provided.</T>}</p>
      {draft ? (
        // In Edit each row's inputs fit the card: Order by and Events read
        // under the item, and the vendor moves the row to that vendor's card.
        <table className="order-lines-edit"><thead><tr>
          <th><T id="order-lists.order-list-detail.item">Item</T></th>
          <th className="order-line-quantity-head"><T id="order-lists.order-list-detail.purchase-qty">Purchase Qty</T></th>
          <th><T id="order-lists.order-list-detail.vendor">Vendor</T></th>
          <th><T id="order-lists.order-list-detail.note">Note</T></th>
          <th className="order-line-remove-head"><span className="sr-only"><T id="order-lists.order-list-detail.remove">Remove</T></span></th>
        </tr></thead>
        <tbody>{draft.lines.map((line) => line.vendorName !== vendor ? null : <tr key={line.itemId}>
          <td>{line.itemName}
            <small className="order-line-meta">{line.orderBy ?? "—"} · <LineReason line={line} /></small></td>
          <td><span className="order-line-quantity"><input aria-label={`Quantity for ${line.itemName}`} type="number" min="0" step="1" value={line.quantity}
            onChange={(event) => setLine(line.itemId, { quantity: event.target.value })} {...edit.field(`lines.${line.itemId}.quantity`)} /> {line.purchaseUnit}</span></td>
          <td><Dropdown aria-label={`Vendor for ${line.itemName}`} variant="field" searchable value={line.vendorId ?? ""}
            options={vendorChoices(line)} onValueChange={(next) => chooseVendor(line, next)} /></td>
          <td><input aria-label={`Note for ${line.itemName}`} maxLength={1000} value={line.note}
            onChange={(event) => setLine(line.itemId, { note: event.target.value })} /></td>
          <td><Button variant="outline" aria-label={`Remove ${line.itemName}`}
            onClick={() => edit.update("lines", (current) => current.filter((other) => other.itemId !== line.itemId))}>
            <T id="order-lists.order-list-detail.remove">Remove</T></Button></td>
        </tr>)}</tbody></table>
      ) : (
        <div className="table-scroll"><table><thead><tr><th><T id="order-lists.order-list-detail.item">Item</T></th><th><T id="order-lists.order-list-detail.purchase-qty">Purchase Qty</T></th><th><T id="order-lists.order-list-detail.order-by">Order By</T></th><th><T id="order-lists.order-list-detail.events">Events</T></th><th><T id="order-lists.order-list-detail.note">Note</T></th></tr></thead>
          <tbody>{data.lines.map((line) => line.vendorName !== vendor ? null : <tr key={line.itemId}>
            <td>{line.itemName}</td><td>{line.quantity} {line.purchaseUnit}</td>
            <td>{line.orderBy ?? "—"}</td><td><LineReason line={line} /></td>
            <td>{line.note}</td>
          </tr>)}</tbody></table></div>
      )}
      {placed && !draft && <VendorOrderPanel list={data} vendor={vendor} showCosts={showCosts}
        canRecord={can("order_lists.approve")} canReceive={can("order_lists.write")}
        onChange={(next, note) => { list.replace(next); setMessage(note); setError(""); }}
        onError={(note) => { setError(note); setMessage(""); }} />}
    </Section></div>)}
    </div>
    </Block>
    <Block id="approval" name="Approval" h={contentHeight}>
      <Section title={<T id="order-lists.approval.title">Approval</T>}>
        <p><span className="status-pill">{statusLabel(data.status)}</span></p>
        {data.status === "draft" && <p className="muted"><T id="order-lists.approval.draft">Not submitted yet. Submit for approval when the list is ready.</T></p>}
        {data.status === "submitted" && <p role="status"><T id="order-lists.order-list-detail.edits-are-locked-until-admin">Edits are locked until Admin approves or rejects this list.</T></p>}
        {data.status === "approved" && !data.orders.length && <p role="status"><T id="order-lists.order-list-detail.approved-place-each-vendor-s">{"Approved. Place each vendor's order on its portal, then record it below."}</T></p>}
        {data.approvalId && can("order_lists.approve") && <p><Link to="/inventory/order/approvals"><T id="order-lists.approval.open-approvals">Open Approvals</T></Link></p>}
      </Section>
    </Block>
    <Block id="history" name="History" h={contentHeight}>
      <Section title={<T id="order-lists.history.title">History</T>}>
        <ErrorText message={changes.error} />
        <OrderListHistory list={data} entries={changes.data ?? []} />
      </Section>
    </Block>
    </PageGrid>
    </RecordPageLayout>
    {adding && draft && <DetailDrawer card="lg" open holdsWork={Object.values(typedIn).some(Boolean)} onClose={() => setAdding(false)}
      title={<T id="order-lists.add-items.title">Add Items</T>}
      description={<T id="order-lists.add-items.every-item">Every item you can order, with its stock and par. Add to Order List puts each on this list; Save Changes keeps them.</T>}>
      {can("inventory.read") && <ReorderTable list="master" onPick={pick} onTyped={noteTyped} />}
      {can("inventory.read") && <ReorderTable list="bar" onPick={pick} onTyped={noteTyped} />}
      {can("recipes.read") && <ReorderTable list="kitchen" onPick={pick} onTyped={noteTyped} />}
    </DetailDrawer>}
    {suggesting && draft && <UpdateSuggestions from={draft.from} to={draft.to} lines={draft.lines.map(lineOf)}
      onApply={applySuggestions} onClose={() => setSuggesting(false)} />}
  </div>;
}

// One vendor's portal order and its deliveries.
function VendorOrderPanel({ list, vendor, showCosts, canRecord, canReceive, onChange, onError }: {
  list: OrderList; vendor: string; showCosts: boolean; canRecord: boolean; canReceive: boolean;
  onChange: (list: OrderList, message: string) => void; onError: (message: string) => void;
}) {
  const orders = list.orders.filter((order) => order.vendorName === vendor);
  const active = orders.find((order) => order.status !== "cancelled");
  const cancelled = orders.filter((order) => order.status === "cancelled");
  const approved = list.lines.filter((line) => line.vendorName === vendor && line.quantity > 0);
  const run = async (action: () => Promise<OrderList>, message: string) => {
    try { onChange(await action(), message); } catch (cause) { onError((cause as Error).message); }
  };
  return <div className="vendor-order order-screen-only">
    {cancelled.map((order) => <p key={order.id} className="vendor-order-cancelled">
      <T id="order-lists.vendor-order-panel.order-was-cancelled" values={{ portalOrderNumber: order.portalOrderNumber }}>{"Order {portalOrderNumber} was cancelled."}</T></p>)}
    {active ? <>
      <h3><T id="order-lists.vendor-order-panel.order" values={{ portalOrderNumber: active.portalOrderNumber, statusLabel: statusLabel(active.status) }}>{"Order {portalOrderNumber} · {statusLabel}"}</T></h3>
      <p><T id="order-lists.vendor-order-panel.ordered-expected" values={{ orderedOn: active.orderedOn, expectedDelivery: active.expectedDelivery }}>{"Ordered {orderedOn} · expected {expectedDelivery}"}</T>{showCosts && <T id="order-lists.vendor-order-panel.total" values={{ dollars: dollars(active.totalCents) }}>{" · total {dollars}"}</T>}</p>
      {active.notes && <p>{active.notes}</p>}
      <div className="table-scroll"><table><thead><tr><th><T id="order-lists.vendor-order-panel.item">Item</T></th><th><T id="order-lists.vendor-order-panel.ordered">Ordered</T></th><th><T id="order-lists.vendor-order-panel.received">Received</T></th><th><T id="order-lists.vendor-order-panel.note">Note</T></th></tr></thead>
        <tbody>{active.lines.map((line) => <tr key={line.itemId}>
          <td>{line.itemName}</td>
          <td>{line.ordered} {line.purchaseUnit}{line.ordered !== line.approvedQuantity && <T id="order-lists.vendor-order-panel.approved" values={{ approvedQuantity: line.approvedQuantity }}>{" (approved {approvedQuantity})"}</T>}</td>
          <td>{line.received} {line.purchaseUnit}</td><td className="vendor-order-note">{line.note || "—"}</td>
        </tr>)}</tbody></table></div>
      {canRecord && active.status === "ordered" && <Button variant="outline"
        onClick={() => void run(() => orderListsApi.cancelOrder(list.id, active.id), "Order cancelled.")}><T id="order-lists.vendor-order-panel.cancel-order">Cancel Order</T></Button>}
      {canReceive && (active.status === "ordered" || active.status === "partially_received") &&
        <ReceiveForm key={`${active.id}-${active.receipts.length}`} order={active} showCosts={showCosts}
          onSubmit={(input) => run(() => orderListsApi.receive(list.id, active.id, input), "Delivery recorded.")} />}
    </> : canRecord && ["approved", "ordered", "partially_received"].includes(list.status) && approved.length > 0 &&
      <RecordOrderForm vendor={vendor} lines={approved} showCosts={showCosts}
        onSubmit={(input) => run(() => orderListsApi.recordOrder(list.id, input), `${vendor} order recorded.`)} />}
  </div>;
}

function RecordOrderForm({ vendor, lines, showCosts, onSubmit }: {
  vendor: string; lines: OrderLine[]; showCosts: boolean;
  onSubmit: (input: Parameters<typeof orderListsApi.recordOrder>[1]) => Promise<void>;
}) {
  const today = utcToBusinessTime(new Date()).date;
  const [portal, setPortal] = useState("");
  const [orderedOn, setOrderedOn] = useState(today);
  const [expected, setExpected] = useState("");
  const [total, setTotal] = useState("");
  const [notes, setNotes] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>(
    Object.fromEntries(lines.map((line) => [line.itemId, String(line.quantity)])));
  const [problem, setProblem] = useState("");
  const save = async () => {
    if (!portal.trim() || !expected) return setProblem("Enter the portal order number and expected delivery date.");
    setProblem("");
    await onSubmit({ vendorName: vendor, portalOrderNumber: portal.trim(), orderedOn, expectedDelivery: expected,
      totalCents: showCosts ? toCents(total) : null, notes,
      lines: lines.map((line) => ({ itemId: line.itemId, ordered: Number(quantities[line.itemId] || 0) })) });
  };
  return <form className="vendor-order-form" aria-label={`Record ${vendor} Order`}
    onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <h3><T id="order-lists.record-order-form.record-the-portal-order">Record the Portal Order</T></h3>
    <ErrorText message={problem} />
    <label><T id="order-lists.record-order-form.portal-order-number">{"Portal Order Number "}</T><input aria-label={`Portal Order Number for ${vendor}`} value={portal}
      onChange={(event) => setPortal(event.target.value)} /></label>
    <label><T id="order-lists.record-order-form.order-date">{"Order Date "}</T><input type="date" aria-label={`Order Date for ${vendor}`} value={orderedOn}
      onChange={(event) => setOrderedOn(event.target.value)} /></label>
    <label><T id="order-lists.record-order-form.expected-delivery">{"Expected Delivery "}</T><input type="date" aria-label={`Expected Delivery for ${vendor}`} value={expected}
      onChange={(event) => setExpected(event.target.value)} /></label>
    {showCosts && <label><T id="order-lists.record-order-form.order-total">{"Order Total ($) "}</T><input type="number" min="0" step="0.01" inputMode="decimal"
      aria-label={`Order Total for ${vendor}`} value={total} onChange={(event) => setTotal(event.target.value)} /></label>}
    {lines.map((line) => <label key={line.itemId}>{line.itemName} ({line.purchaseUnit})
      <input type="number" min="0" step="1" inputMode="decimal" aria-label={`Ordered Quantity for ${line.itemName}`}
        value={quantities[line.itemId]} onChange={(event) => setQuantities({ ...quantities, [line.itemId]: event.target.value })} /></label>)}
    <label><T id="order-lists.record-order-form.changes-or-notes">{"Changes or Notes "}</T><input aria-label={`Order Notes for ${vendor}`} value={notes}
      onChange={(event) => setNotes(event.target.value)} /></label>
    <Button type="submit"><T id="order-lists.record-order-form.mark-as-ordered">Mark As Ordered</T></Button>
  </form>;
}

function ReceiveForm({ order, showCosts, onSubmit }: {
  order: VendorOrder; showCosts: boolean;
  onSubmit: (input: Parameters<typeof orderListsApi.receive>[2]) => Promise<void>;
}) {
  const eG1CaseShortPlaceholder = useCopy("order-lists.receive-form.e-g-1-case-short.placeholder", "e.g. 1 case short, 2 bottles broken");
  const open = order.lines.filter((line) => outstanding(line) > 0);
  const [received, setReceived] = useState<Record<string, string>>(
    Object.fromEntries(open.map((line) => [line.itemId, String(outstanding(line))])));
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [complete, setComplete] = useState(false);
  const save = async () => {
    await onSubmit({ complete, lines: open.map((line) => ({ itemId: line.itemId,
      quantity: Number(received[line.itemId] || 0),
      unitCostCents: showCosts ? toCents(costs[line.itemId] ?? "") : null,
      note: notes[line.itemId] ?? "" })) });
    setCosts({}); setNotes({}); setComplete(false);
  };
  return <form className="vendor-order-form" aria-label={`Receive Order ${order.portalOrderNumber}`}
    onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <h3><T id="order-lists.receive-form.receive-a-delivery">Receive a Delivery</T></h3>
    {open.map((line) => <fieldset key={line.itemId}>
      <legend><T id="order-lists.receive-form.to-come" values={{ itemName: line.itemName, outstanding: outstanding(line), purchaseUnit: line.purchaseUnit }}>{"{itemName} · {outstanding} {purchaseUnit} to come"}</T></legend>
      <label><T id="order-lists.receive-form.received" values={{ purchaseUnit: line.purchaseUnit }}>{"Received ({purchaseUnit}) "}</T><input type="number" min="0" step="any" inputMode="decimal"
        aria-label={`Received Quantity for ${line.itemName}`} value={received[line.itemId] ?? ""}
        onChange={(event) => setReceived({ ...received, [line.itemId]: event.target.value })} /></label>
      {showCosts && <label><T id="order-lists.receive-form.actual-cost-per" values={{ purchaseUnit: line.purchaseUnit }}>{"Actual Cost Per {purchaseUnit} ($) "}</T><input type="number" min="0" step="0.01" inputMode="decimal"
        aria-label={`Actual Unit Cost for ${line.itemName}`} value={costs[line.itemId] ?? ""}
        onChange={(event) => setCosts({ ...costs, [line.itemId]: event.target.value })} /></label>}
      <label><T id="order-lists.receive-form.short-or-damaged">{"Short or Damaged "}</T><input aria-label={`Delivery Note for ${line.itemName}`} value={notes[line.itemId] ?? ""}
        placeholder={eG1CaseShortPlaceholder} data-copy-id="order-lists.receive-form.e-g-1-case-short.placeholder"
        onChange={(event) => setNotes({ ...notes, [line.itemId]: event.target.value })} /></label>
    </fieldset>)}
    <label className="vendor-order-complete"><RoundCheck checked={complete}
      onChange={(event) => setComplete(event.target.checked)} /><T id="order-lists.receive-form.nothing-more-is-coming-on">{" Nothing more is coming on this order"}</T></label>
    <Button type="submit"><T id="order-lists.receive-form.record-delivery">Record Delivery</T></Button>
  </form>;
}
