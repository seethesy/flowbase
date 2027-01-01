import type { ReactNode } from "react";
import { T } from "../../app/copy";
import type { HistoryEntry } from "../../../shared/audit";
import type { OrderList } from "../../../shared/order-lists";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";

// One line for each thing a save changed: the title, the start date, the end date.
function detailChanges({ changes, actorName }: HistoryEntry): ReactNode[] {
  const name = actorName ?? "Someone";
  const value = (key: string, side: "before" | "after") => String(changes[key]?.[side] ?? "");
  const [before, after] = [value("title", "before"), value("title", "after")];
  const day = (key: string, side: "before" | "after") => formatBusinessDate(value(key, side));
  return [
    changes.title && (before && after
      ? <T id="order-lists.history.title-changed" values={{ name, before, after }}>{"{name} changed the title from {before} to {after}"}</T>
      : after ? <T id="order-lists.history.title-added" values={{ name, after }}>{"{name} added the title {after}"}</T>
        : <T id="order-lists.history.title-removed" values={{ name, before }}>{"{name} removed the title {before}"}</T>),
    changes.from && <T id="order-lists.history.from-changed" values={{ name, before: day("from", "before"), after: day("from", "after") }}>{"{name} changed the start date from {before} to {after}"}</T>,
    changes.to && <T id="order-lists.history.to-changed" values={{ name, before: day("to", "before"), after: day("to", "after") }}>{"{name} changed the end date from {before} to {after}"}</T>,
  ].filter(Boolean);
}

// The list's history, oldest first: built, its title and dates changed, each
// vendor order placed (or cancelled) and each delivery.
export function OrderListHistory({ list, entries }: { list: OrderList; entries: readonly HistoryEntry[] }) {
  const history: { at: string; text: ReactNode }[] = [
    { at: list.createdAt, text: list.createdBy
      ? <T id="order-lists.history.built-by" values={{ name: list.createdBy.name }}>{"Built by {name}"}</T>
      : <T id="order-lists.history.built">Built</T> },
    ...entries.filter((entry) => entry.action === "update").flatMap((entry) => detailChanges(entry).map((text) => ({ at: entry.at, text }))),
    ...list.orders.flatMap((order) => [
      { at: order.createdAt, text: <T id="order-lists.history.ordered" values={{ vendor: order.vendorName, number: order.portalOrderNumber }}>{"{vendor} order {number} placed"}</T> },
      ...order.receipts.map((receipt) => ({ at: receipt.at, text: <T id="order-lists.history.delivery" values={{ vendor: order.vendorName }}>{"{vendor} delivery received"}</T> })),
    ]),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return <ol className="order-list-history">{history.map((entry, index) => <li key={index}>
    {entry.text}<small className="muted"> · {formatBusinessDateTime(entry.at)}</small>
  </li>)}</ol>;
}
