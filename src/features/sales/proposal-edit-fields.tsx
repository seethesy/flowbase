import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { proposalLineKinds } from "../../../shared/proposal-mapping";
import {
  formatCents,
  parseDollars,
  parsePercent,
  parseQuantity,
  pricingTotals,
  type PercentRow,
  type PricedLine,
} from "../../../shared/proposal-pricing";
import { isInternalEventType, type FlowEvent } from "../../../shared/core-records";
import { T, useCopy } from "../../app/copy";
import { Button, InfoItem } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { ListSelect } from "../common/list-fields";
import { EventClientInput } from "../events/event-detail";
import type { EventDraft } from "../events/event-form";
import { SalespeopleNames, SalespeoplePicker } from "../events/event-salesperson";
import { formatBusinessDate } from "../../../shared/time";

// The proposal page's Edit fields. The record's details are the
// event's own (which keeps the proposal in step), so editing one here writes
// the record. The priced lines total themselves as they are typed.

export const lineKindLabels: Record<(typeof proposalLineKinds)[number], string> = {
  menu: "Menu",
  rental: "Rental",
  decor: "Decor",
  service: "Service",
  supply: "Supply",
  drink: "Drink",
};

// A line as typed: quantity and price stay text until Save.
export type LineDraft = Omit<PricedLine, "quantity" | "unitPriceCents"> & { quantity: string; price: string };

export const lineDraftsOf = (lines: readonly PricedLine[]): LineDraft[] =>
  lines.map(({ quantity, unitPriceCents, ...line }) => ({
    ...line,
    quantity: quantity === null ? "" : String(quantity),
    price: unitPriceCents === null ? "" : (unitPriceCents / 100).toFixed(2),
  }));

// The lines for Save, or the first problem with them.
export function pricedLinesOf(drafts: readonly LineDraft[]): { lines: PricedLine[]; error: string } {
  const lines: PricedLine[] = [];
  for (const [index, { quantity, price, ...line }] of drafts.entries()) {
    const label = line.name.trim() || `Line ${index + 1}`;
    if (!line.name.trim()) return { lines, error: `Line ${index + 1} needs a name.` };
    const parsedQuantity = parseQuantity(quantity);
    if (parsedQuantity === undefined) return { lines, error: `Enter a quantity of 0 or more for ${label}.` };
    const parsedPrice = parseDollars(price);
    if (parsedPrice === undefined) return { lines, error: `Enter a price in dollars for ${label}, like 25.00.` };
    lines.push({ ...line, name: line.name.trim(), quantity: parsedQuantity, unitPriceCents: parsedPrice });
  }
  return { lines, error: "" };
}

// A percentage row as typed: its percent stays text until Save.
export type PercentDraft = Omit<PercentRow, "percent"> & { percent: string };
export const percentDraftsOf = (rows: readonly PercentRow[]): PercentDraft[] =>
  rows.map((row) => ({ ...row, percent: String(row.percent) }));
export function percentRowsOf(drafts: readonly PercentDraft[]): { rows: PercentRow[]; error: string } {
  const rows: PercentRow[] = [];
  for (const [index, draft] of drafts.entries()) {
    const label = draft.label.trim();
    if (!label) return { rows, error: `Percentage row ${index + 1} needs a name.` };
    const percent = parsePercent(draft.percent);
    if (percent === undefined || percent === null) return { rows, error: `Enter a percentage from 0 to 100 for ${label}.` };
    rows.push({ id: draft.id, label, percent });
  }
  return { rows, error: "" };
}

// Totals of the lines as typed; a quantity, price or percentage that isn't a
// number yet counts as none.
export function draftTotals(drafts: readonly LineDraft[], percents: readonly PercentDraft[] = []) {
  return pricingTotals(
    drafts.map((line) => ({
      id: line.id,
      quantity: parseQuantity(line.quantity) ?? null,
      unitPriceCents: parseDollars(line.price) ?? null,
    })),
    percents.map((row) => ({ id: row.id, percent: parsePercent(row.percent) ?? null })),
  );
}

const newLine = (): LineDraft => ({
  id: `line-${crypto.randomUUID()}`,
  kind: "menu",
  section: "",
  name: "",
  notes: "",
  quantity: "1",
  price: "",
});

export function PricedLinesEditor({
  lines,
  percentRows,
  onChange,
  onChangePercentRows,
}: {
  lines: LineDraft[];
  percentRows: PercentDraft[];
  onChange: (lines: LineDraft[]) => void;
  onChangePercentRows: (rows: PercentDraft[]) => void;
}) {
  const namePlaceholder = useCopy("proposal-page.lines.name.placeholder", "Item name");
  const percentPlaceholder = useCopy("proposal-page.percent.name.placeholder", "Sales tax, service fee or gratuity");
  const totals = draftTotals(lines, percentRows);
  const updatePercent = (index: number, change: Partial<PercentDraft>) =>
    onChangePercentRows(percentRows.map((row, at) => (at === index ? { ...row, ...change } : row)));
  const update = (index: number, change: Partial<LineDraft>) =>
    onChange(lines.map((line, at) => (at === index ? { ...line, ...change } : line)));
  const move = (index: number, by: number) => {
    const next = [...lines];
    const [line] = next.splice(index, 1);
    next.splice(index + by, 0, line);
    onChange(next);
  };
  return (
    <section className="proposal-lines" aria-label="Line items">
      <h3><T id="proposal-page.lines.title">Line items</T></h3>
      {lines.length ? (
        <div className="proposal-lines-scroll">
          <table className="proposal-lines-table">
            <thead>
              <tr>
                <th><T id="proposal-page.lines.section">Section</T></th>
                <th><T id="proposal-page.lines.kind">Kind</T></th>
                <th><T id="proposal-page.lines.name">Name</T></th>
                <th><T id="proposal-page.lines.notes">Notes</T></th>
                <th className="numeric"><T id="proposal-page.lines.quantity">Qty</T></th>
                <th className="numeric"><T id="proposal-page.lines.unit-price">Unit price ($)</T></th>
                <th className="numeric"><T id="proposal-page.lines.total">Total</T></th>
                <th><span className="sr-only"><T id="proposal-page.lines.actions">Actions</T></span></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const unpriced = totals.unpriced.includes(line.id);
                const label = line.name.trim() || `line ${index + 1}`;
                return (
                  <tr key={line.id} className={unpriced ? "proposal-line--unpriced" : undefined}>
                    <td><input aria-label={`Section for ${label}`} value={line.section} maxLength={100} onChange={(event) => update(index, { section: event.target.value })} /></td>
                    <td>
                      <Dropdown aria-label={`Kind for ${label}`} value={line.kind} onChange={(event) => update(index, { kind: event.target.value as LineDraft["kind"] })}>
                        {proposalLineKinds.map((kind) => <option key={kind} value={kind}>{lineKindLabels[kind]}</option>)}
                      </Dropdown>
                    </td>
                    <td><input aria-label={`Name for line ${index + 1}`} value={line.name} maxLength={200} placeholder={namePlaceholder} data-copy-id="proposal-page.lines.name.placeholder" onChange={(event) => update(index, { name: event.target.value })} /></td>
                    <td><input aria-label={`Notes for ${label}`} value={line.notes} maxLength={2000} onChange={(event) => update(index, { notes: event.target.value })} /></td>
                    <td className="numeric"><input aria-label={`Quantity for ${label}`} inputMode="decimal" value={line.quantity} onChange={(event) => update(index, { quantity: event.target.value })} /></td>
                    <td className="numeric">
                      <input aria-label={`Unit price for ${label}`} inputMode="decimal" value={line.price} onChange={(event) => update(index, { price: event.target.value })} />
                      {unpriced && <small className="proposal-line-flag"><T id="proposal-page.lines.no-price">No price (counts as $0)</T></small>}
                    </td>
                    <td className="numeric" aria-label={`Total for ${label}`}>{formatCents(totals.lineTotals.get(line.id) ?? 0)}</td>
                    <td className="proposal-line-actions">
                      <Button variant="ghost" size="icon" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} aria-hidden /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Move ${label} down`} disabled={index === lines.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} aria-hidden /></Button>
                      <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${label}`} onClick={() => onChange(lines.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted"><T id="proposal-page.lines.none">No line items yet.</T></p>
      )}
      <div className="proposal-lines-add">
        <Button variant="outline" onClick={() => onChange([...lines, newLine()])}>
          <Plus size={14} aria-hidden /><T id="proposal-page.lines.add">Add line</T>
        </Button>
        {/* Tax, fees or gratuity as a percentage of the subtotal. */}
        <Button variant="outline" disabled={percentRows.length >= 10}
          onClick={() => onChangePercentRows([...percentRows, { id: `percent-${crypto.randomUUID()}`, label: "", percent: "" }])}>
          <Plus size={14} aria-hidden /><T id="proposal-page.percent.add">Add percentage (tax, fee)</T>
        </Button>
      </div>
      <dl className="proposal-totals">
        <div><dt><T id="proposal-page.lines.subtotal">Subtotal</T></dt><dd aria-label="Subtotal">{formatCents(totals.subtotalCents)}</dd></div>
        {percentRows.map((row, index) => {
          const label = row.label.trim() || `percentage row ${index + 1}`;
          return (
            <div key={row.id} className="proposal-percent-row">
              <dt>
                <input aria-label={`Name for percentage row ${index + 1}`} value={row.label} maxLength={100} placeholder={percentPlaceholder}
                  data-copy-id="proposal-page.percent.name.placeholder" onChange={(event) => updatePercent(index, { label: event.target.value })} />
                <input aria-label={`Percent for ${label}`} inputMode="decimal" className="proposal-percent-input" value={row.percent}
                  onChange={(event) => updatePercent(index, { percent: event.target.value })} />
                <span aria-hidden>%</span>
                <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${label}`} onClick={() => onChangePercentRows(percentRows.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
              </dt>
              <dd aria-label={`Amount for ${label}`}>{formatCents(totals.percentTotals.get(row.id) ?? 0)}</dd>
            </div>
          );
        })}
        <div className="proposal-totals__grand"><dt><T id="proposal-page.lines.grand-total">Total</T></dt><dd aria-label="Total">{formatCents(totals.totalCents)}</dd></div>
      </dl>
      {totals.unpriced.length > 0 && (
        <p className="proposal-line-flag" role="status">
          <T id="proposal-page.lines.unpriced" values={{ count: totals.unpriced.length }}>{"{count} line(s) have no price and count as $0."}</T>
        </p>
      )}
    </section>
  );
}

// The record's details, synced: these write the lead/event itself.
export function EventDetailsEditor({
  event,
  draft,
  onChange,
  venues,
}: {
  event: FlowEvent;
  draft: EventDraft;
  onChange: (draft: EventDraft) => void;
  venues: { id: string; name: string }[];
}) {
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => onChange({ ...draft, [key]: value });
  return (
    <section className="proposal-event-details" aria-label="Event details">
      <h3><T id="proposal-page.event.title">Event details</T></h3>
      <p className="muted"><T id="proposal-page.event.synced">These are the record's own details: a change here changes the lead/event everywhere.</T></p>
      <div className="info-grid">
        <InfoItem editing label={<T id="proposal-page.event.client">Client and point of contact</T>} input={
          <EventClientInput clientId={draft.clientId} pocContactId={draft.pocContactId ?? null}
            onChange={(change) => onChange({ ...draft, ...change })} />
        }>{event.client?.name ?? "—"}</InfoItem>
        <InfoItem editing label={<T id="proposal-page.event.name">Event name</T>} input={
          <input aria-label="Event name" value={draft.title} maxLength={200} onChange={(change) => set("title", change.target.value)} />
        }>{event.title}</InfoItem>
        <InfoItem editing label={<T id="proposal-page.event.type">Event type</T>} input={
          <ListSelect label="Event type" list="event_type" leaveOut={isInternalEventType} value={draft.eventType ?? ""} onChange={(value) => set("eventType", value)} />
        }>{event.eventType}</InfoItem>
        {/* the full width, so the date and both times fit on one line. */}
        <InfoItem editing wide label={<T id="proposal-page.event.date-and-times">Date and times</T>} input={
          <span className="info-item-inputs">
            <input aria-label="Event date" type="date" value={draft.date} onChange={(change) => set("date", change.target.value)} />
            <TimeInput aria-label="Start time" value={draft.startTime} onChange={(change) => set("startTime", change.target.value)} />
            <TimeInput aria-label="End time" value={draft.endTime ?? ""} onChange={(change) => set("endTime", change.target.value || null)} />
          </span>
        }>{formatBusinessDate(event.date)}</InfoItem>
        <InfoItem editing label={<T id="proposal-page.event.guests">Guests</T>} input={
          <input aria-label="Guests" type="number" min={0} value={draft.guestCount} onChange={(change) => set("guestCount", change.target.value)} />
        }>{event.guestCount ?? "—"}</InfoItem>
        <InfoItem editing label={<T id="proposal-page.event.venue">Venue</T>} input={
          <Dropdown aria-label="Venue" value={draft.venueId ?? ""} onChange={(change) => set("venueId", change.target.value || null)}>
            <option value="">No venue (use the location)</option>
            {venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
          </Dropdown>
        }>{event.venue?.name ?? "—"}</InfoItem>
        <InfoItem editing label={<T id="proposal-page.event.location">Location</T>} input={
          <input aria-label="Location" value={draft.address ?? ""} maxLength={500} onChange={(change) => set("address", change.target.value)} />
        }>{event.address}</InfoItem>
        {/* several salespeople, the first being the lead one. */}
        <InfoItem editing label={<T id="proposal-page.event.salespeople">Salespeople</T>} input={
          <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} />
        }><SalespeopleNames people={event.salespeople} empty="—" /></InfoItem>
      </div>
    </section>
  );
}
