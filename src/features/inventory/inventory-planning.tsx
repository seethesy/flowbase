import { useState } from "react";
import type { ItemAllocationRow } from "../../../shared/allocation";
import type { InventoryItem } from "../../../shared/inventory";
import { conflictStateLabels, holdStatusLabels } from "../../../shared/reservations";
import { addLocalDays, businessToday } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import { LoadingSkeleton, Section, ErrorText, RecordBubble } from "../../components/shared";
import { planningApi } from "../../services/planning";
import { ConflictsLimit } from "../events/conflicts-limit";
import { date } from "../events/event-format";
import { quantityLabel } from "./inventory-labels";
import { T, LabelT } from "../../app/copy";
import "../events/event-planning.css";

// What an item is committed to, on the item page: a
// rental's availability over a chosen range, its holds and open conflicts, and a
// consumable's allocations in booking order. Event titles come back null for events
// the viewer can't open; those rows show no title and no link.

const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 4 });
const today = () => businessToday();
const hiddenEvent = <span className="muted"><T id="inventory-planning.screen.an-event-you-can-t">{"An event you can't open"}</T></span>;

export function ItemPlanning({ item }: { item: InventoryItem }) {
  if (item.kind === "rental") return <RentalPlanning item={item} />;
  if (item.kind === "consumable") return <ConsumablePlanning item={item} />;
  return null;
}

function RentalPlanning({ item }: { item: InventoryItem }) {
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(() => addLocalDays(today(), 13));
  const valid = Boolean(from) && Boolean(to) && from <= to;
  // The range is part of the key, so changing it loads the new availability.
  const availability = useResource(["inventory-availability", item.id, from, to], () =>
    valid ? planningApi.availability(item.id, from, to) : Promise.resolve(null),
  );
  const conflicts = useResource(["inventory-conflicts", item.id], () =>
    planningApi.itemConflicts(item.id),
  );
  const figures = availability.data;
  return (
    <>
      <Section title={<T id="inventory-planning.rental-planning.availability">Availability</T>}>
        <form className="planning-add" aria-label="Availability Range" onSubmit={(e) => e.preventDefault()}>
          <label>
            <T id="inventory-planning.rental-planning.from">{"From "}</T><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            <T id="inventory-planning.rental-planning.to">{"To "}</T><input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </form>
        {!valid && (
          <ErrorText message={<T id="inventory-planning.rental-planning.choose-a-range-that-ends">Choose a range that ends on or after the day it starts.</T>} />
        )}
        {valid && availability.error && <ErrorText message={availability.error} />}
        {valid && !availability.error && !figures && <LoadingSkeleton />}
        {valid && figures && (
          <>
            <table className="stock-table" aria-label="Availability for the Range">
              <tbody>
                <tr>
                  <th scope="row"><T id="inventory-planning.rental-planning.owned">Owned</T></th>
                  <td>{quantityLabel(figures.owned, item.unit)}</td>
                </tr>
                <tr>
                  <th scope="row"><T id="inventory-planning.rental-planning.available">Available</T></th>
                  <td>{figures.onRequest ? <T id="inventory-planning.rental-planning.available-on-request">Available on request</T> : quantityLabel(figures.available ?? 0, item.unit)}</td>
                </tr>
                <tr>
                  <th scope="row"><T id="inventory-planning.rental-planning.available-with-tentative-holds">Available With Tentative Holds</T></th>
                  <td>
                    {figures.onRequest
                      ? <T id="inventory-planning.rental-planning.available-on-request">Available on request</T>
                      : quantityLabel(figures.availableWithTentative ?? 0, item.unit)}
                  </td>
                </tr>
              </tbody>
            </table>
            <h3><T id="inventory-planning.rental-planning.holds-in-this-range">Holds in This Range</T></h3>
            <ul className="planning-list">
              {figures.holds.map((hold) => (
                <li className="planning-row" key={hold.id}>
                  {hold.eventTitle ? (
                    <RecordBubble kind="event" id={hold.eventId}>{hold.eventTitle}</RecordBubble>
                  ) : (
                    hiddenEvent
                  )}
                  <span className="muted">
                    <LabelT id="labels.hold-status" value={hold.status}>{holdStatusLabels[hold.status]}</LabelT> · {date(hold.windowStart)}–{date(hold.windowEnd)}
                  </span>
                  {hold.issue && (
                    <span className={`planning-badge ${hold.issue}`}>
                      {hold.issue === "conflict" ? <T id="inventory-planning.rental-planning.conflict-short" values={{ number: number(hold.shortfall) }}>{"Conflict: {number} short"}</T> : <T id="inventory-planning.rental-planning.warning-short" values={{ number: number(hold.shortfall) }}>{"Warning: {number} short"}</T>}
                    </span>
                  )}
                  <span className="planning-actions">{number(hold.quantity)}</span>
                </li>
              ))}
              {!figures.holds.length && <li className="muted"><T id="inventory-planning.rental-planning.nothing-is-held-in-this">Nothing is held in this range.</T></li>}
            </ul>
          </>
        )}
      </Section>
      <Section title={<T id="inventory-planning.rental-planning.open-conflicts">Open Conflicts</T>}>
        <ErrorText message={conflicts.error} />
        {!conflicts.error && !conflicts.data && <LoadingSkeleton />}
        {conflicts.data && (
          <ul className="planning-list">
            {conflicts.data.rows.map((conflict) => (
              <li className="planning-row" key={conflict.id}>
                <span className={`planning-badge ${conflict.kind}`}>
                  {conflict.kind === "conflict" ? <T id="inventory-planning.rental-planning.conflict">Conflict</T> : <T id="inventory-planning.rental-planning.warning">Warning</T>}
                </span>
                {conflict.eventTitle ? (
                  <RecordBubble kind="event" id={conflict.eventId}>
                    {conflict.eventTitle}
                    {conflict.eventDate ? ` · ${date(conflict.eventDate)}` : ""}
                  </RecordBubble>
                ) : (
                  hiddenEvent
                )}
                <span>
                  <T id="inventory-planning.rental-planning.short-of" values={{ number: number(conflict.shortfall), number2: number(conflict.allocated), number3: number(conflict.quantity) }}>{"{number} short ({number2} of {number3})"}</T>
                </span>
                {conflict.state !== "open" && <span className="muted"><LabelT id="labels.conflict-state" value={conflict.state}>{conflictStateLabels[conflict.state]}</LabelT></span>}
              </li>
            ))}
            {!conflicts.data.rows.length && <li className="muted"><T id="inventory-planning.rental-planning.no-open-conflicts">No open conflicts.</T></li>}
          </ul>
        )}
        <ConflictsLimit more={conflicts.data?.more} />
      </Section>
    </>
  );
}

function ConsumablePlanning({ item }: { item: InventoryItem }) {
  const allocations = useResource(["inventory-allocations", item.id], () => planningApi.allocations(item.id));
  return (
    <Section title={<T id="inventory-planning.consumable-planning.allocations">Allocations</T>}>
      <ErrorText message={allocations.error} />
      {!allocations.error && !allocations.data && <LoadingSkeleton />}
      {allocations.data &&
        (allocations.data.length ? (
          <table className="stock-table" aria-label="Allocations in Booking Order">
            <thead>
              <tr>
                <th><T id="inventory-planning.consumable-planning.event">Event</T></th>
                <th><T id="inventory-planning.consumable-planning.date">Date</T></th>
                <th><T id="inventory-planning.consumable-planning.required">Required</T></th>
                <th><T id="inventory-planning.consumable-planning.allocated">Allocated</T></th>
                <th><T id="inventory-planning.consumable-planning.shortage">Shortage</T></th>
                <th><T id="inventory-planning.consumable-planning.projected-stock">Projected Stock</T></th>
                <th><T id="inventory-planning.consumable-planning.order-by">Order By</T></th>
              </tr>
            </thead>
            <tbody>
              {allocations.data.map((row) => (
                <AllocationRow key={row.eventId} row={row} unit={item.unit} />
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted"><T id="inventory-planning.consumable-planning.no-event-needs-this-item">No event needs this item yet.</T></p>
        ))}
    </Section>
  );
}

function AllocationRow({ row, unit }: { row: ItemAllocationRow; unit: InventoryItem["unit"] }) {
  return (
    <tr>
      <td>{row.eventTitle ? <RecordBubble kind="event" id={row.eventId}>{row.eventTitle}</RecordBubble> : hiddenEvent}</td>
      <td>{row.eventDate ? date(row.eventDate) : "—"}</td>
      <td>{quantityLabel(row.required, unit)}</td>
      <td>{quantityLabel(row.allocated, unit)}</td>
      <td>{row.shortage > 0 ? <strong>{quantityLabel(row.shortage, unit)}</strong> : "—"}</td>
      <td>{quantityLabel(row.projectedStock, unit)}</td>
      <td>{row.orderBy ? date(row.orderBy) : "—"}</td>
    </tr>
  );
}
