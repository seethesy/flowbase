import { Dropdown } from "../../components/ui/Dropdown";
import { useEffect, useState, type ReactNode } from "react";
import { Copy, Plus, Printer, Trash2 } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  requirementBasisLabels,
  type Requirement,
} from "../../../shared/allocation";
import {
  holdStatusLabels,
  resolutionMethodLabels,
  type Conflict,
  type Reservation,
  type ResolveInput,
} from "../../../shared/reservations";
import { useResource } from "../../app/useResource";
import { Button, LoadingSkeleton, Section, ErrorText, FactText } from "../../components/shared";
import { allPages, inventoryApi } from "../../services/core";
import { planningApi } from "../../services/planning";
import { preparationApi } from "../../services/preparation";
import { rentalRequestStatuses, rentalRequestText, type RentalRequest } from "../../../shared/rental-requests";
import { date } from "./event-format";
import { T, useCopy, LabelT } from "../../app/copy";
import { ConflictsLimit } from "./conflicts-limit";
import "./event-planning.css";

// What the event needs from the warehouse and the pantry: the
// equipment it holds, the conflicts those holds are in, and the consumables it
// requires with what is short and when to order. Bar quantities are the Drinks
// tab's on the Menu card.

const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 4 });

// The Operations page's inventory cards are blocks of their own:
// Equipment holds, Vendor rental requests and Consumable needs. They share one
// copy of the event's planning data (the same resource keys). each
// loads with the page and shows its rows, None yet or the error, never a
// spinner once its requests end.
export type InventoryCard = "holds" | "rentals" | "needs";

const cardTitles: Record<InventoryCard, ReactNode> = {
  holds: <T id="event-planning.planning-sections.equipment-holds">Equipment Holds</T>,
  rentals: <T id="event-planning.rental-requests-section.vendor-rental-requests">Vendor Rental Requests</T>,
  needs: <T id="event-planning.planning-sections.consumable-needs">Consumable Needs</T>,
};

export function EventInventoryCard(props: { event: FlowEvent; canEdit: boolean; card: InventoryCard }) {
  return <PlanningCard {...props} />;
}

// The event's planning data, shared by its four cards.
function usePlanningData(event: FlowEvent) {
  const holds = useResource(["event-holds", event.id], () => planningApi.holds(event.id));
  const conflicts = useResource(["event-conflicts", event.id], () =>
    planningApi.eventConflicts(event.id),
  );
  const needs = useResource(["event-requirements", event.id], () =>
    planningApi.requirements(event.id),
  );
  const items = useResource(
    ["inventory-items", "all"],
    () => allPages((cursor) => inventoryApi.list({}, cursor)),
    { reference: true },
  );
  const rentals = useResource(["event-rental-requests", event.id], () => preparationApi.rentalRequests(event.id));
  return { holds, conflicts, needs, items, rentals };
}

function PlanningCard({
  event,
  canEdit,
  card,
}: {
  event: FlowEvent;
  canEdit: boolean;
  card: InventoryCard;
}) {
  const { holds, conflicts, needs, items, rentals } = usePlanningData(event);
  const [error, setError] = useState("");
  // Each card waits only for its own data, so one slow or failed
  // request never leaves another card loading.
  const own = card === "holds" ? [holds, conflicts] : card === "rentals" ? [rentals] : [needs];
  const failed = own.map((resource) => resource.error).find(Boolean);
  if (failed)
    return (
      <Section title={cardTitles[card]}>
        <ErrorText message={failed} />
      </Section>
    );
  if (own.some((resource) => !resource.data))
    return <Section title={cardTitles[card]}><LoadingSkeleton /></Section>;
  const rentalItems = (items.data ?? []).filter((item) => item.kind === "rental");
  const consumables = (items.data ?? []).filter((item) => item.kind === "consumable");
  // Bar lines are shown and edited on the Drinks tab.
  const otherNeeds = (needs.data ?? []).filter((need) => need.source !== "bar");
  const reloadAll = () => {
    holds.reload();
    conflicts.reload();
    rentals.reload();
  };
  // Runs a change, then shows the fresh holds and conflicts.
  const act = async (run: () => Promise<unknown>) => {
    setError("");
    try {
      await run();
      reloadAll();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const open = (conflicts.data?.rows ?? []).filter((conflict) => conflict.state !== "resolved");
  if (card === "holds") return (
      <Section title={<T id="event-planning.planning-sections.equipment-holds">Equipment Holds</T>}>
        <ErrorText message={error} />
        {open.map((conflict) => (
          <ConflictCard
            key={conflict.id}
            conflict={conflict}
            canEdit={canEdit}
            rentals={rentalItems}
            onResolve={(input) =>
              act(() => planningApi.resolve(conflict.id, input))
            }
          />
        ))}
        <ConflictsLimit more={conflicts.data?.more} />
        <ul className="planning-list">
          {(holds.data ?? []).map((hold) => (
            <HoldRow
              key={hold.id}
              hold={hold}
              canEdit={canEdit}
              onChange={(quantity) => act(() => planningApi.updateHold(hold.id, quantity))}
              onRemove={() => act(() => planningApi.removeHold(hold.id))}
            />
          ))}
          {!holds.data?.length && <li className="muted"><T id="event-planning.planning-sections.no-equipment-held-yet">None yet</T></li>}
        </ul>
        {canEdit && (
          <AddLine
            label="Hold Equipment"
            options={rentalItems}
            onAdd={(itemId, quantity) =>
              act(() => planningApi.placeHold(event.id, { itemId, quantity }))
            }
          />
        )}
      </Section>
  );
  if (card === "rentals") return (
      <RentalRequestsSection
        requests={rentals.data ?? []}
        canEdit={canEdit}
        onSave={async (request, input) => {
          rentals.replace(await preparationApi.updateRentalRequest(event.id, request.vendorId, input));
        }}
      />
  );
  if (card === "needs") return (
    <>
      <ErrorText message={error} />
      <Section title={<T id="event-planning.planning-sections.consumable-needs">Consumable Needs</T>}>
        <ul className="planning-list">
          {otherNeeds.map((need) => (
            <NeedRow
              key={`${need.itemId}:${need.source}`}
              need={need}
              canEdit={canEdit && need.source === "manual"}
              onRemove={() =>
                act(async () => {
                  await planningApi.setRequirements(event.id, {
                    lines: (needs.data ?? [])
                      .filter((line) => line.source === "manual" && line.itemId !== need.itemId)
                      .map(({ itemId, basis, quantity }) => ({ itemId, basis, quantity })),
                  });
                  needs.reload();
                })
              }
            />
          ))}
          {!otherNeeds.length && <li className="muted"><T id="event-planning.planning-sections.no-consumables-required-yet">None yet</T></li>}
        </ul>
        {canEdit && (
          <AddLine
            label="Add Need"
            options={consumables}
            allowPerGuest
            onAdd={(itemId, quantity, basis) =>
              act(async () => {
                const manual = (needs.data ?? [])
                  .filter((line) => line.source === "manual" && line.itemId !== itemId)
                  .map(({ itemId: id, basis: b, quantity: q }) => ({ itemId: id, basis: b, quantity: q }));
                await planningApi.setRequirements(event.id, {
                  lines: [...manual, { itemId, basis: basis ?? "fixed", quantity }],
                });
                needs.reload();
              })
            }
          />
        )}
      </Section>
    </>
  );
  return null;
}

function RentalRequestsSection({ requests, canEdit, onSave }: {
  requests: RentalRequest[];
  canEdit: boolean;
  onSave: (request: RentalRequest, input: { status: RentalRequest["status"];
    method: RentalRequest["method"]; details: string }) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState<string | null>(null);
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add("printing-rental-request");
    const clear = () => { document.body.classList.remove("printing-rental-request"); setPrinting(null); };
    window.addEventListener("afterprint", clear, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", clear); document.body.classList.remove("printing-rental-request"); };
  }, [printing]);
  const save = async (request: RentalRequest, patch: Partial<Pick<RentalRequest, "status" | "method" | "details">>) => {
    setError("");
    try {
      await onSave(request, { status: patch.status ?? request.status,
        method: patch.method ?? request.method, details: patch.details ?? request.details });
    } catch (cause) { setError((cause as Error).message); }
  };
  return (
    <Section title={<T id="event-planning.rental-requests-section.vendor-rental-requests">Vendor Rental Requests</T>}>
      <ErrorText message={error} />
      {!requests.length && <p className="muted"><T id="event-planning.rental-requests-section.no-vendor-rentals-are-held">None yet</T></p>}
      {requests.map((request) => (
        <article key={request.vendorId} className="rental-request-document" data-print={printing === request.vendorId}>
          <h3><T id="event-planning.rental-requests-section.rental-request" values={{ vendorName: request.vendorName }}>{"Rental Request: {vendorName}"}</T></h3>
          <p><strong><T id="event-planning.rental-requests-section.event">Event:</T></strong> {request.eventTitle} · {date(request.eventDate)}</p>
          {canEdit ? (
            <div className="rental-request-controls">
              <label><T id="event-planning.rental-requests-section.status">{"Status "}</T><Dropdown aria-label={`${request.vendorName} Request Status`} value={request.status}
                onChange={(event) => void save(request, { status: event.target.value as RentalRequest["status"] })}>
                {rentalRequestStatuses.map((status) => <option key={status} value={status}>{status}</option>)}
              </Dropdown></label>
              <label><T id="event-planning.rental-requests-section.fulfillment">{"Fulfillment "}</T><Dropdown aria-label={`${request.vendorName} Fulfillment`} value={request.method}
                onChange={(event) => void save(request, { method: event.target.value as RentalRequest["method"] })}>
                <option value="delivery">Delivery</option><option value="pickup">Pickup</option>
              </Dropdown></label>
              <label><T id="event-planning.rental-requests-section.delivery-or-pickup-details">{"Delivery or Pickup Details "}</T><input aria-label={`${request.vendorName} Delivery Details`}
                defaultValue={request.details} onBlur={(event) => {
                  if (event.target.value !== request.details) void save(request, { details: event.target.value });
                }} /></label>
            </div>
          ) : <p>{request.status} · {request.method}: {request.details || <T id="event-planning.rental-requests-section.details-to-confirm">Details to confirm</T>}</p>}
          <p className="rental-request-print-details"><strong>{request.method === "delivery" ? <T id="event-planning.rental-requests-section.delivery">Delivery:</T> : <T id="event-planning.rental-requests-section.pickup">Pickup:</T>}</strong> {request.details || <T id="event-planning.rental-requests-section.details-to-confirm">Details to confirm</T>}</p>
          <table><thead><tr><th><T id="event-planning.rental-requests-section.item">Item</T></th><th><T id="event-planning.rental-requests-section.quantity">Quantity</T></th><th><T id="event-planning.rental-requests-section.rental-dates">Rental Dates</T></th></tr></thead>
            <tbody>{request.lines.map((line) => <tr key={line.itemId}><td>{line.name}</td><td>{number(line.quantity)}</td>
              <td>{date(line.from)}–{date(line.through)}</td></tr>)}</tbody></table>
          <div className="rental-request-actions">
            <Button variant="outline" onClick={() => setPrinting(request.vendorId)}><Printer size={14} /><T id="event-planning.rental-requests-section.print-request">{" Print Request"}</T></Button>
            <Button variant="outline" onClick={() => void navigator.clipboard.writeText(rentalRequestText(request))}>
              <Copy size={14} /><T id="event-planning.rental-requests-section.copy-text">{" Copy Text"}</T></Button>
          </div>
        </article>
      ))}
    </Section>
  );
}

function HoldRow({
  hold,
  canEdit,
  onChange,
  onRemove,
}: {
  hold: Reservation;
  canEdit: boolean;
  onChange: (quantity: number) => void;
  onRemove: () => void;
}) {
  const [quantity, setQuantity] = useState(String(hold.quantity));
  return (
    <li className="planning-row">
      <strong>{hold.itemName}</strong>
      <span className="muted">
        <LabelT id="labels.hold-status" value={hold.status}>{holdStatusLabels[hold.status]}</LabelT> · {date(hold.windowStart)}–{date(hold.windowEnd)}
      </span>
      {hold.issue && (
        <span className={`status-pill status-pill--${hold.issue === "conflict" ? "error" : "warning"} planning-badge ${hold.issue}`}>
          {hold.issue === "conflict" ? <T id="event-planning.hold-row.conflict-short" values={{ number: number(hold.shortfall) }}>{"Conflict: {number} short"}</T> : <T id="event-planning.hold-row.warning-short" values={{ number: number(hold.shortfall) }}>{"Warning: {number} short"}</T>}
        </span>
      )}
      {canEdit ? (
        <span className="planning-actions">
          <input
            aria-label={`Quantity of ${hold.itemName}`}
            type="number"
            min={0}
            step="any"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            onBlur={() => {
              const next = Number(quantity);
              if (next > 0 && next !== hold.quantity) onChange(next);
              else setQuantity(String(hold.quantity));
            }}
          />
          <Button variant="destructive-ghost" aria-label={`Release ${hold.itemName}`} onClick={onRemove}>
            <Trash2 size={14} />
          </Button>
        </span>
      ) : (
        <span>{number(hold.quantity)}</span>
      )}
    </li>
  );
}

function NeedRow({
  need,
  canEdit,
  onRemove,
}: {
  need: Requirement;
  canEdit: boolean;
  onRemove: () => void;
}) {
  return (
    <li className="planning-row">
      <strong>{need.itemName}</strong>
      {need.source !== "manual" && <small className="muted">{need.source}</small>}
      <span className="muted">
        {need.basis === "per_guest" ? <T id="event-planning.need-row.per-guest-needs" values={{ number: number(need.quantity), unit: need.unit, number2: number(need.required) }}>{"{number} {unit} per guest → needs {number2} {unit}"}</T> : <T id="event-planning.need-row.needs" values={{ number: number(need.quantity), unit: need.unit, number2: number(need.required) }}>{"{number} {unit} → needs {number2} {unit}"}</T>}
      </span>
      {need.shortage !== null && need.shortage > 0 && (
        <span className="status-pill status-pill--error planning-badge conflict">
          <FactText><T id="event-planning.need-row.short" values={{ number: number(need.shortage), unit: need.unit }}>{"Short {number} {unit}"}</T>
          {need.orderBy ? <T id="event-planning.need-row.order-by" values={{ orderBy: date(need.orderBy) }}>{" · order by {orderBy}"}</T> : ""}</FactText>
        </span>
      )}
      {need.shortage === 0 && <span className="status-pill status-pill--success planning-badge ok"><T id="event-planning.need-row.covered">Covered</T></span>}
      {need.shortage === null && <span className="muted"><T id="event-planning.need-row.allocated-once-confirmed">Allocated once the event is Confirmed</T></span>}
      {canEdit && (
        <Button variant="destructive-ghost" aria-label={`Remove ${need.itemName}`} onClick={onRemove}>
          <Trash2 size={14} />
        </Button>
      )}
    </li>
  );
}

function AddLine({
  label,
  options,
  allowPerGuest = false,
  onAdd,
}: {
  label: string;
  options: { id: string; name: string }[];
  allowPerGuest?: boolean;
  onAdd: (itemId: string, quantity: number, basis?: "fixed" | "per_guest") => void;
}) {
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [basis, setBasis] = useState<"fixed" | "per_guest">("fixed");
  return (
    <form
      className="planning-add"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        const amount = Number(quantity);
        if (!itemId || !(amount > 0)) return;
        onAdd(itemId, amount, basis);
        setItemId("");
        setQuantity("1");
      }}
    >
      <Dropdown aria-label="Item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
        <option value="">Choose an item</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </Dropdown>
      <input
        aria-label="Quantity"
        type="number"
        min={0}
        step="any"
        value={quantity}
        onChange={(e) => setQuantity(e.target.value)}
      />
      {allowPerGuest && (
        <Dropdown
          aria-label="Basis"
          value={basis}
          onChange={(e) => setBasis(e.target.value === "per_guest" ? "per_guest" : "fixed")}
        >
          {(["fixed", "per_guest"] as const).map((value) => (
            <option key={value} value={value}>
              {requirementBasisLabels[value]}
            </option>
          ))}
        </Dropdown>
      )}
      <Button type="submit" variant="outline" disabled={!itemId}>
        <Plus size={14} />
        {label}
      </Button>
    </form>
  );
}

function ConflictCard({
  conflict,
  canEdit,
  rentals,
  onResolve,
}: {
  conflict: Conflict;
  canEdit: boolean;
  rentals: { id: string; name: string }[];
  onResolve: (input: ResolveInput) => void;
}) {
  const notePlaceholder = useCopy("event-planning.conflict-card.note.placeholder", "Note");
  // A kit's part follows the kit's hold: the risk can be accepted here, and the
  // quantity is changed on the kit.
  const methods: readonly ResolveInput["method"][] = conflict.kitName
    ? ["accept_risk"]
    : ["substitute", "sub_rent", "adjust", "accept_risk"];
  const [method, setMethod] = useState<ResolveInput["method"]>(methods[0]);
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const needsItem = method === "substitute" || method === "sub_rent";
  const submit = () => {
    if (method === "adjust") onResolve({ method, quantity: Number(quantity), note });
    else if (method === "accept_risk") onResolve({ method, note });
    else onResolve({ method, itemId, note });
  };
  return (
    <div className={`planning-conflict ${conflict.kind}`} role="group" aria-label={`${conflict.itemName} Conflict`}>
      <p>
        <strong>{conflict.kind === "conflict" ? <T id="event-planning.conflict-card.conflict">Conflict:</T> : <T id="event-planning.conflict-card.warning">Warning:</T>}</strong> {conflict.itemName}
        {conflict.kitName ? <T id="event-planning.conflict-card.in" values={{ kitName: conflict.kitName }}>{" (in {kitName})"}</T> : ""}{conflict.state === "accepted" ? <T id="event-planning.conflict-card.is-short-of-risk-accepted" values={{ number: number(conflict.shortfall), number2: number(conflict.allocated), number3: number(conflict.quantity) }}>{" is {number} short ({number2} of {number3}, risk accepted)."}</T> : <T id="event-planning.conflict-card.is-short-of" values={{ number: number(conflict.shortfall), number2: number(conflict.allocated), number3: number(conflict.quantity) }}>{" is {number} short ({number2} of {number3})."}</T>}
      </p>
      {canEdit && conflict.state === "open" && (
        <form
          className="planning-add"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Dropdown
            aria-label="Resolution"
            value={method}
            onChange={(e) => setMethod(e.target.value as ResolveInput["method"])}
          >
            {methods.map((value) => (
              <option key={value} value={value}>
                {resolutionMethodLabels[value]}
              </option>
            ))}
          </Dropdown>
          {needsItem && (
            <Dropdown aria-label="Replacement Item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Choose an item</option>
              {rentals
                .filter((rental) => rental.id !== conflict.itemId)
                .map((rental) => (
                  <option key={rental.id} value={rental.id}>
                    {rental.name}
                  </option>
                ))}
            </Dropdown>
          )}
          {method === "adjust" && (
            <input
              aria-label="New Quantity"
              type="number"
              min={0}
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          )}
          <input aria-label="Note" placeholder={notePlaceholder} data-copy-id="event-planning.conflict-card.note.placeholder" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="outline">
            <T id="event-planning.conflict-card.resolve">Resolve</T>
          </Button>
        </form>
      )}
    </div>
  );
}
