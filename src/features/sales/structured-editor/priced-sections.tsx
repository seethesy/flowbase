import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Lock, LockOpen, Plus, Trash2 } from "lucide-react";
import {
  adjustmentTypes,
  pricedSections,
  type BlockOf,
  type PricedSection,
} from "../../../../shared/document-template";
import { formatCents, parseDollars, parsePercent, parseQuantity } from "../../../../shared/proposal-pricing";
import {
  cateringCents,
  estimatedBreakdown,
  rentalLineCents,
  staffingLineCents,
  type Adjustment,
  type RentalLine,
  type StructuredContext,
  type StructuredDocument,
} from "../../../../shared/structured-document";
import { T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { proposalsApi } from "../../../services/proposals";
import { ListSuggestions } from "../../common/list-fields";
import { breakdownLabels } from "../../documents/render/proposal-model";

// FLOW-518: the structured editor's priced sections. Every section adds,
// removes and reorders its lines. Prices sit behind a lock per section, locked
// each time the editor opens: locked prices are text Tab skips; unlocking makes
// them inputs. Totals come from the shared pure functions
// (shared/structured-document.ts), in whole cents.

export type PricedProps = {
  context: StructuredContext;
  document: StructuredDocument;
  editable: boolean;
  onChange: (document: StructuredDocument) => void;
  onError: (message: string) => void;
};
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};

// --- Building blocks ------------------------------------------------------------------

export function PriceLock({ locked, onToggle, section }: { locked: boolean; onToggle: () => void; section: string }) {
  return (
    <button type="button" className={`price-lock${locked ? "" : " price-lock-open"}`} aria-pressed={!locked}
      aria-label={locked ? `Unlock prices in ${section}` : `Lock prices in ${section}`} onClick={onToggle}>
      {locked ? <Lock size={12} aria-hidden /> : <LockOpen size={12} aria-hidden />}
      {locked ? <T id="structured-editor.priced.locked">Prices locked</T> : <T id="structured-editor.priced.unlocked">Price unlocked</T>}
    </button>
  );
}

// A price: text while locked (not focusable), a dollar input once unlocked.
export function Price({ label, cents, locked, disabled, onChange, allowEmpty = false }: {
  label: string;
  cents: number | null;
  locked: boolean;
  disabled: boolean;
  onChange: (cents: number | null) => void;
  allowEmpty?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  // FLOW-838: no price reads "No price", locked or as the empty box's placeholder.
  const noPrice = useCopy("structured-editor.priced.no-price", "No price");
  if (locked) return <span className="price-text" aria-label={label}>{cents === null ? noPrice : formatCents(cents)}</span>;
  return (
    <input className="price-input" aria-label={label} inputMode="decimal" disabled={disabled} placeholder={allowEmpty ? noPrice : undefined}
      value={typed ?? (cents === null ? "" : (cents / 100).toFixed(2))}
      onChange={(event) => {
        setTyped(event.target.value);
        const parsed = parseDollars(event.target.value);
        if (parsed === undefined) return;
        if (parsed === null && !allowEmpty) onChange(0);
        else onChange(parsed);
      }}
      onBlur={() => setTyped(null)} />
  );
}

export function NumberInput({ label, value, disabled, onChange, step }: { label: string; value: number; disabled: boolean; onChange: (value: number) => void; step?: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input className="qty-input" aria-label={label} inputMode="decimal" step={step} disabled={disabled} value={typed ?? String(value)}
      onChange={(event) => {
        setTyped(event.target.value);
        const parsed = parseQuantity(event.target.value);
        if (parsed !== undefined) onChange(parsed ?? 0);
      }}
      onBlur={() => setTyped(null)} />
  );
}

export function RowTools({ label, index, count, editable, onMove, onRemove }: {
  label: string; index: number; count: number; editable: boolean; onMove: (by: number) => void; onRemove: () => void;
}) {
  return (
    <span className="priced-row-tools">
      <Button variant="ghost" size="icon" aria-label={`Move ${label} up`} disabled={!editable || index === 0} onClick={() => onMove(-1)}><ArrowUp size={12} aria-hidden /></Button>
      <Button variant="ghost" size="icon" aria-label={`Move ${label} down`} disabled={!editable || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={12} aria-hidden /></Button>
      <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${label}`} disabled={!editable} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button>
    </span>
  );
}

// Keyboard-driven search: arrows move, Enter picks, Escape closes (AC7).
export type SearchOption = { id: string; label: string; hint?: string; added?: boolean };
// FLOW-519: `browse` lists the options before anything is typed (opened by
// focus or Down), with the create entry always last.
export function SearchAdd({ label, placeholder, options, disabled, onPick, createLabel, onCreate, browse = false }: {
  label: string;
  placeholder: string;
  options: SearchOption[];
  disabled: boolean;
  onPick: (id: string) => void;
  createLabel?: (typed: string) => ReactNode;
  onCreate?: (typed: string) => void;
  browse?: boolean;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Leaving the box closes the list a moment later (so a click on an option
  // still lands). Coming back first cancels that close: a quick leave and
  // return (fill a custom item's form, then search again) keeps the new list open.
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepOpen = () => { clearTimeout(closing.current); closing.current = undefined; };
  useEffect(() => keepOpen, []);
  const typed = query.trim().toLocaleLowerCase();
  const matches = typed
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(typed) || (option.hint ?? "").toLocaleLowerCase().includes(typed)).slice(0, 12)
    : browse ? options.slice(0, 50) : [];
  const entries: { key: string; text: ReactNode; hint?: string; added?: boolean; run: () => void }[] = [
    ...matches.map((option) => ({ key: option.id, text: option.label, hint: option.hint, added: option.added, run: () => { onPick(option.id); close(); } })),
    ...(onCreate && createLabel && (query.trim() || browse) ? [{ key: "create", text: createLabel(query.trim()), run: () => { onCreate(query.trim()); close(); } }] : []),
  ];
  function close() { setOpen(false); setQuery(""); setActive(0); }
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((at) => Math.min(at + 1, entries.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((at) => Math.max(at - 1, 0)); }
    else if (event.key === "Enter") { event.preventDefault(); const entry = entries[active]; if (entry && !entry.added) entry.run(); }
    else if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
  };
  const shown = open && entries.length > 0;
  return (
    <div className="search-add">
      <input role="combobox" aria-label={label} aria-expanded={shown} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={shown && entries[active] ? `${listId}-${entries[active].key}` : undefined}
        placeholder={placeholder} value={query} disabled={disabled}
        onChange={(event) => { keepOpen(); setQuery(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={keys} onFocus={() => { keepOpen(); if (browse) setOpen(true); }}
        onBlur={() => { keepOpen(); closing.current = setTimeout(() => { closing.current = undefined; setOpen(false); }, 150); }} />
      {shown && (
        <ul id={listId} role="listbox" aria-label={label} className="search-add-list">
          {entries.map((entry, index) => (
            <li key={entry.key} id={`${listId}-${entry.key}`} role="option" aria-selected={index === active} aria-disabled={entry.added || undefined}
              className={index === active ? "active" : undefined}
              onMouseDown={(event) => { event.preventDefault(); if (!entry.added) entry.run(); }}>
              <span>{entry.text}</span>
              {entry.hint && <small className="muted"> {entry.hint}</small>}
              {entry.added && <small className="muted"> · <T id="structured-editor.search.already-added">already added</T></small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const useCatalog = (proposalId: string) =>
  useResource(["structured-catalog", proposalId], () => proposalsApi.structuredCatalog(proposalId), { reference: true });

// --- Catering quote (AC1, AC7, AC9) ----------------------------------------------------

export function CateringEditor({ context, document, editable, onChange, onError }: PricedProps) {
  const [locked, setLocked] = useState(true);
  const [form, setForm] = useState<{ name: string; price: string; details: string } | null>(null);
  const [formError, setFormError] = useState("");
  const catalog = useCatalog(context.proposalId);
  const searchPlaceholder = useCopy("structured-editor.catering.search.placeholder", "Search menu items");
  const catering = document.catering;
  const guests = context.guestCount ?? 0;
  const perGuestTotal = (catering.perGuestCents ?? 0) * guests;
  const customTotal = catering.customItems.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  const setCatering = (change: Partial<StructuredDocument["catering"]>, next: StructuredDocument = document) =>
    onChange({ ...next, catering: { ...next.catering, ...change } });

  // A menu item's associated rentals go to Rentals, never to the quote (AC9).
  const syncRentals = async (menuItems: StructuredDocument["catering"]["menuItems"]) => {
    const withMenu = { ...document, catering: { ...catering, menuItems } };
    onChange(withMenu);
    try {
      const recipeIds = menuItems.flatMap((item) => (item.recipeId ? [item.recipeId] : []));
      const { rentals } = await proposalsApi.structuredRentals(context.proposalId, document.rentals, recipeIds);
      onChange({ ...withMenu, rentals });
    } catch (cause) {
      onError((cause as Error).message);
    }
  };
  const added = new Set(catering.menuItems.map((item) => item.recipeId));
  const options: SearchOption[] = (catalog.data?.menuItems ?? []).map((recipe) => ({ id: recipe.id, label: recipe.name, hint: recipe.category, added: added.has(recipe.id) }));
  const pick = (id: string) => {
    const recipe = catalog.data?.menuItems.find((one) => one.id === id);
    if (!recipe || added.has(id)) return;
    void syncRentals([...catering.menuItems, { id: newId("menu"), recipeId: recipe.id, name: recipe.name, group: recipe.category }]);
  };
  const saveCustom = () => {
    if (!form) return;
    const price = parseDollars(form.price);
    if (!form.name.trim()) return setFormError("Enter a name.");
    // FLOW-700: the price is optional; a blank one is stored as no price.
    if (price === undefined) return setFormError("Enter a price in dollars, or leave it empty.");
    setCatering({ customItems: [...catering.customItems, { id: newId("custom-item"), name: form.name.trim(), priceCents: price, details: form.details.trim() }] });
    setForm(null);
    setFormError("");
  };

  return (
    <div className="priced-section">
      <div className="priced-section-head">
        <PriceLock locked={locked} onToggle={() => setLocked(!locked)} section="Catering quote" />
      </div>
      <p className="priced-formula">
        <Price label="Price per guest" cents={catering.perGuestCents} locked={locked} disabled={!editable} allowEmpty onChange={(perGuestCents) => setCatering({ perGuestCents })} />
        {" × "}<T id="structured-editor.catering.guests" values={{ count: guests }}>{"{count} guests"}</T>{" = "}
        <strong aria-label="Per guest amount">{formatCents(perGuestTotal)}</strong>
        {" + "}<T id="structured-editor.catering.custom-items">custom items</T>{" "}{formatCents(customTotal)}
      </p>

      <h4><T id="structured-editor.catering.menu-items">Menu items</T></h4>
      {catering.menuItems.length === 0 && <p className="muted"><T id="structured-editor.catering.no-menu">No menu items yet.</T></p>}
      <ol className="priced-list">
        {catering.menuItems.map((item, index) => (
          <li key={item.id} className="priced-row">
            <span className="priced-name">{item.name}</span>
            {item.group && <small className="muted">{item.group}</small>}
            <RowTools label={item.name} index={index} count={catering.menuItems.length} editable={editable}
              onMove={(by) => setCatering({ menuItems: move(catering.menuItems, index, by) })}
              onRemove={() => void syncRentals(catering.menuItems.filter((_, at) => at !== index))} />
          </li>
        ))}
      </ol>
      <SearchAdd label="Add item" placeholder={searchPlaceholder} options={options} disabled={!editable}
        onPick={pick} createLabel={(typed) => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.catering.create-custom" values={{ typed }}>{'Create a custom item "{typed}"'}</T></>}
        onCreate={(typed) => { setForm({ name: typed, price: "", details: "" }); setFormError(""); }} />
      {form && (
        <form className="priced-custom-form" aria-label="Custom item" noValidate onSubmit={(event) => { event.preventDefault(); saveCustom(); }}>
          <label><T id="structured-editor.catering.custom.name">Name</T>
            <input aria-label="Custom item name" required maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </label>
          <label><T id="structured-editor.catering.custom.price">Price (optional)</T>
            <input aria-label="Custom item price" inputMode="decimal" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
          </label>
          <label><T id="structured-editor.catering.custom.details">Notes</T>
            <input aria-label="Custom item notes" maxLength={1000} value={form.details} onChange={(event) => setForm({ ...form, details: event.target.value })} />
          </label>
          <ErrorText message={formError} />
          <span className="form-actions">
            <Button type="submit"><T id="structured-editor.catering.custom.add">Add custom item</T></Button>
            <Button variant="ghost" onClick={() => setForm(null)}><T id="structured-editor.catering.custom.cancel">Cancel</T></Button>
          </span>
        </form>
      )}

      <h4><T id="structured-editor.catering.custom-heading">Custom items · priced on their own, added on top</T></h4>
      {/* FLOW-838: column headings over the custom item rows. */}
      {catering.customItems.length > 0 && (
        <div className="priced-row-custom priced-custom-columns">
          <span><T id="structured-editor.catering.custom.column.item">Item</T></span>
          <span><T id="structured-editor.catering.custom.column.details">Details</T></span>
          <span><T id="structured-editor.catering.custom.column.price">Price</T></span>
        </div>
      )}
      <ol className="priced-list">
        {catering.customItems.map((item, index) => {
          const update = (change: Partial<typeof item>) => setCatering({ customItems: catering.customItems.map((one, at) => (at === index ? { ...one, ...change } : one)) });
          return (
            <li key={item.id} className="priced-row priced-row-custom">
              <input aria-label={`Custom item ${index + 1} name`} value={item.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
              <input aria-label={`Custom item ${index + 1} notes`} value={item.details} maxLength={1000} disabled={!editable} onChange={(event) => update({ details: event.target.value })} />
              <Price label={`Price of ${item.name || `custom item ${index + 1}`}`} cents={item.priceCents} locked={locked} disabled={!editable} allowEmpty onChange={(priceCents) => update({ priceCents })} />
              <RowTools label={item.name || `custom item ${index + 1}`} index={index} count={catering.customItems.length} editable={editable}
                onMove={(by) => setCatering({ customItems: move(catering.customItems, index, by) })}
                onRemove={() => setCatering({ customItems: catering.customItems.filter((_, at) => at !== index) })} />
            </li>
          );
        })}
      </ol>
      <p className="priced-total"><T id="structured-editor.catering.total">Food total</T> <strong aria-label="Food total">{formatCents(cateringCents(catering, context.guestCount))}</strong></p>
    </div>
  );
}

// --- Staffing (AC2) ----------------------------------------------------------------------

export function StaffingEditor({ document, editable, onChange }: PricedProps) {
  const [locked, setLocked] = useState(true);
  const positionsId = useId();
  const lines = document.staffing;
  const set = (staffing: StructuredDocument["staffing"]) => onChange({ ...document, staffing });
  return (
    <div className="priced-section">
      <div className="priced-section-head"><PriceLock locked={locked} onToggle={() => setLocked(!locked)} section="Staffing" /></div>
      <ListSuggestions id={positionsId} list="staff_position" />
      <table className="priced-table" aria-label="Staffing lines">
        <thead><tr>
          <th><T id="structured-editor.staffing.position">Position</T></th>
          <th><T id="structured-editor.staffing.rate">Hourly rate</T></th>
          <th><T id="structured-editor.staffing.hours">Staff hours</T></th>
          <th><T id="structured-editor.staffing.count"># of staff</T></th>
          <th><T id="structured-editor.staffing.total">Total</T></th>
          <th />
        </tr></thead>
        <tbody>
          {lines.map((line, index) => {
            const update = (change: Partial<typeof line>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
            const name = line.position || `staffing line ${index + 1}`;
            return (
              <tr key={line.id}>
                <td><input aria-label={`Position ${index + 1}`} list={positionsId} value={line.position} maxLength={200} disabled={!editable} onChange={(event) => update({ position: event.target.value })} /></td>
                <td><Price label={`Hourly rate for ${name}`} cents={line.hourlyRateCents} locked={locked} disabled={!editable} onChange={(cents) => update({ hourlyRateCents: cents ?? 0 })} /></td>
                <td><NumberInput label={`Staff hours for ${name}`} value={line.hours} disabled={!editable} onChange={(hours) => update({ hours })} /></td>
                <td><NumberInput label={`Number of staff for ${name}`} value={line.count} disabled={!editable} onChange={(count) => update({ count: Math.round(count) })} /></td>
                <td>{formatCents(staffingLineCents(line))}</td>
                <td><RowTools label={name} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Button variant="outline" disabled={!editable || lines.length >= 100}
        onClick={() => set([...lines, { id: newId("staff"), position: "", hourlyRateCents: 0, hours: 0, count: 1 }])}>
        <Plus size={14} aria-hidden /><T id="structured-editor.staffing.add">Add staffing line</T>
      </Button>
      <p className="priced-total"><T id="structured-editor.staffing.section-total">Staffing total</T> <strong aria-label="Staffing total">{formatCents(lines.reduce((sum, line) => sum + staffingLineCents(line), 0))}</strong></p>
    </div>
  );
}

// --- Rentals (AC3) ------------------------------------------------------------------------

export function RentalsEditor({ context, document, editable, onChange }: PricedProps) {
  const [locked, setLocked] = useState(true);
  const catalog = useCatalog(context.proposalId);
  const searchPlaceholder = useCopy("structured-editor.rentals.search.placeholder", "Search the Master Inventory");
  const lines = document.rentals;
  const set = (rentals: RentalLine[]) => onChange({ ...document, rentals });
  const onList = new Set(lines.map((line) => line.itemId));
  const options: SearchOption[] = (catalog.data?.rentals ?? []).map((item) => ({ id: item.id, label: item.name, hint: item.category, added: onList.has(item.id) }));
  const pick = (id: string) => {
    const item = catalog.data?.rentals.find((one) => one.id === id);
    if (!item || onList.has(id)) return;
    set([...lines, {
      id: newId("rental"), itemId: item.id, item: item.name, details: "", category: item.category,
      unitPriceCents: item.rentalPriceCents ?? 0, quantity: 1, source: "manual", generatedQuantity: null, associatedFrom: [],
    }]);
  };
  return (
    <div className="priced-section">
      <div className="priced-section-head">
        <PriceLock locked={locked} onToggle={() => setLocked(!locked)} section="Rentals" />
        <small className="muted"><T id="structured-editor.rentals.linked">The event's linked inventory items: saving the version updates them.</T></small>
      </div>
      <table className="priced-table" aria-label="Rental lines">
        <thead><tr>
          <th><T id="structured-editor.rentals.item">Rental item</T></th>
          <th><T id="structured-editor.rentals.details">Details</T></th>
          <th><T id="structured-editor.rentals.unit-price">Unit price</T></th>
          <th><T id="structured-editor.rentals.qty">Qty</T></th>
          <th><T id="structured-editor.rentals.total">Total</T></th>
          <th />
        </tr></thead>
        <tbody>
          {lines.map((line, index) => {
            const update = (change: Partial<RentalLine>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
            return (
              <tr key={line.id}>
                <td>{line.item}{line.source === "associated" && <small className="muted"> · <T id="structured-editor.rentals.associated">from the menu</T></small>}</td>
                <td><input aria-label={`Details for ${line.item}`} value={line.details} maxLength={500} disabled={!editable} onChange={(event) => update({ details: event.target.value })} /></td>
                <td><Price label={`Unit price of ${line.item}`} cents={line.unitPriceCents} locked={locked} disabled={!editable} onChange={(cents) => update({ unitPriceCents: cents ?? 0 })} /></td>
                <td><NumberInput label={`Quantity of ${line.item}`} value={line.quantity} disabled={!editable} onChange={(quantity) => update({ quantity })} /></td>
                <td>{formatCents(rentalLineCents(line))}</td>
                <td><RowTools label={line.item} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <SearchAdd label="Add rental" placeholder={searchPlaceholder} options={options} disabled={!editable} onPick={pick} />
      <p className="priced-total"><T id="structured-editor.rentals.section-total">Rentals total</T> <strong aria-label="Rentals total">{formatCents(lines.reduce((sum, line) => sum + rentalLineCents(line), 0))}</strong></p>
    </div>
  );
}

// --- Fees ----------------------------------------------------------------------------------

export function FeesEditor({ document, editable, onChange }: PricedProps) {
  const [locked, setLocked] = useState(true);
  const lines = document.fees;
  const set = (fees: StructuredDocument["fees"]) => onChange({ ...document, fees });
  return (
    <div className="priced-section">
      <div className="priced-section-head"><PriceLock locked={locked} onToggle={() => setLocked(!locked)} section="Fees" /></div>
      <ol className="priced-list">
        {lines.map((line, index) => {
          const update = (change: Partial<typeof line>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
          const name = line.name || `fee ${index + 1}`;
          return (
            <li key={line.id} className="priced-row">
              <input aria-label={`Fee ${index + 1} name`} value={line.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
              <Price label={`Amount of ${name}`} cents={line.amountCents} locked={locked} disabled={!editable} onChange={(cents) => update({ amountCents: cents ?? 0 })} />
              <RowTools label={name} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} />
            </li>
          );
        })}
      </ol>
      <Button variant="outline" disabled={!editable || lines.length >= 50} onClick={() => set([...lines, { id: newId("fee"), name: "Delivery fee", amountCents: 0 }])}>
        <Plus size={14} aria-hidden /><T id="structured-editor.fees.add">Add fee line</T>
      </Button>
    </div>
  );
}

// --- Estimated breakdown (AC4, AC5, AC8) ---------------------------------------------------

const typeLabels: Record<Adjustment["type"], string> = { fee: "Fee", discount: "Discount", tax: "Tax" };

export function BreakdownEditor({ block, context, document, editable, onChange }: PricedProps & { block: BlockOf<"breakdown"> }) {
  const adjustments = document.adjustments ?? block.adjustments;
  const breakdown = estimatedBreakdown(document, adjustments, breakdownLabels, context.guestCount);
  const amounts = new Map(breakdown.adjustments.map((row) => [row.id, row.cents]));
  const set = (next: Adjustment[]) => onChange({ ...document, adjustments: next });
  const typed = useRef<Record<string, string>>({});
  const [, redraw] = useState(0);
  const add = (type: Adjustment["type"]) =>
    set([...adjustments, { id: newId(type), label: type === "discount" ? "Discount" : "Fee", type, mode: "percent", amount: 0, appliesTo: "all" }]);
  return (
    <div className="priced-section breakdown-editor">
      <table className="priced-table" aria-label="Estimated breakdown">
        <tbody>
          {breakdown.sections.map((row) => (
            <tr key={row.key} className="breakdown-section"><th scope="row">{row.label}</th><td colSpan={4} /><td>{formatCents(row.cents)}</td><td /></tr>
          ))}
          <tr className="breakdown-subtotal">
            <th scope="row"><T id="structured-editor.breakdown.before-fees">Total before fees</T></th><td colSpan={4} />
            <td aria-label="Total before fees">{formatCents(breakdown.beforeFeesCents)}</td><td />
          </tr>
          {adjustments.map((row, index) => {
            const update = (change: Partial<Adjustment>) => set(adjustments.map((one, at) => (at === index ? { ...one, ...change } as Adjustment : one)));
            const name = row.label || `adjustment ${index + 1}`;
            const amountText = typed.current[row.id] ?? (row.mode === "percent" ? String(row.amount) : (row.amount / 100).toFixed(2));
            return (
              <tr key={row.id}>
                <td><input aria-label={`Adjustment ${index + 1} label`} value={row.label} maxLength={100} disabled={!editable} onChange={(event) => update({ label: event.target.value })} /></td>
                <td>
                  <Dropdown aria-label={`Kind of ${name}`} value={row.type} disabled={!editable} onChange={(event) => update({ type: event.target.value as Adjustment["type"] })}>
                    {adjustmentTypes.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
                  </Dropdown>
                </td>
                <td>
                  <Dropdown aria-label={`Amount type of ${name}`} value={row.mode} disabled={!editable}
                    onChange={(event) => { delete typed.current[row.id]; update({ mode: event.target.value as Adjustment["mode"], amount: 0 }); }}>
                    <option value="percent">Percent</option>
                    <option value="fixed">Fixed</option>
                  </Dropdown>
                </td>
                <td>
                  <input aria-label={`Amount of ${name}`} inputMode="decimal" value={amountText} disabled={!editable}
                    onChange={(event) => {
                      typed.current[row.id] = event.target.value;
                      redraw((at) => at + 1);
                      const value = row.mode === "percent" ? parsePercent(event.target.value) : parseDollars(event.target.value);
                      if (value !== undefined) update({ amount: value ?? 0 });
                    }}
                    onBlur={() => { delete typed.current[row.id]; redraw((at) => at + 1); }} />
                </td>
                <td><AppliesTo name={name} value={row.appliesTo} disabled={!editable} onChange={(appliesTo) => update({ appliesTo })} /></td>
                <td aria-label={`${name} amount`}>{formatCents(amounts.get(row.id) ?? 0)}</td>
                <td><Button variant="destructive-ghost" size="icon" aria-label={`Remove ${name}`} disabled={!editable} onClick={() => set(adjustments.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button></td>
              </tr>
            );
          })}
          <tr className="breakdown-total">
            <th scope="row"><T id="structured-editor.breakdown.total">Total Cost</T></th><td colSpan={4} />
            <td aria-label="Total Cost">{formatCents(breakdown.totalCents)}</td><td />
          </tr>
        </tbody>
      </table>
      <span className="form-actions">
        <Button variant="outline" disabled={!editable || adjustments.length >= 20} onClick={() => add("discount")}><Plus size={14} aria-hidden /><T id="structured-editor.breakdown.add-discount">Add discount</T></Button>
        <Button variant="outline" disabled={!editable || adjustments.length >= 20} onClick={() => add("fee")}><Plus size={14} aria-hidden /><T id="structured-editor.breakdown.add-fee">Add fee</T></Button>
      </span>
    </div>
  );
}

// Which sections a percent row is worked out on: all, or some.
function AppliesTo({ name, value, disabled, onChange }: { name: string; value: Adjustment["appliesTo"]; disabled: boolean; onChange: (value: Adjustment["appliesTo"]) => void }) {
  const picked = value === "all" ? [...pricedSections] : value;
  const toggle = (section: PricedSection) => {
    const next = picked.includes(section) ? picked.filter((one) => one !== section) : [...picked, section];
    if (!next.length) return;
    onChange(next.length === pricedSections.length ? "all" : pricedSections.filter((one) => next.includes(one)));
  };
  return (
    <details className="applies-to">
      <summary aria-label={`Applies to, for ${name}`}>{value === "all" ? <T id="structured-editor.breakdown.applies-all">All sections</T> : value.map((section) => breakdownLabels[section]).join(", ")}</summary>
      {pricedSections.map((section) => (
        <label key={section}>
          <RoundCheck checked={picked.includes(section)} disabled={disabled} onChange={() => toggle(section)} aria-label={`${name} applies to ${breakdownLabels[section]}`} />
          {breakdownLabels[section]}
        </label>
      ))}
    </details>
  );
}
