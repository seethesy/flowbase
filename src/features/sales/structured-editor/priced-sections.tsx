import { availableFoodPackages, foodPackageCopySchema, packageCents, type FoodPackageCopy } from "../../../../shared/food-packages";
import type { StructuredCatalog } from "../../../../shared/structured-document";
import { usePermissions } from "../../../app/permissions";
import { planningApi } from "../../../services/planning";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Lock, LockOpen, Plus, Trash2, X } from "lucide-react";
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
import { Plural, T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { Button, DetailDrawer, ErrorText } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { proposalsApi } from "../../../services/proposals";
import { ListSuggestions } from "../../common/list-fields";
import { breakdownLabels } from "../../../../shared/proposal-model";
import { Chip, PhoneAdd, PhoneRow, PhoneRowsHead, PhoneTotal, RowSheet, SheetActions, SheetField, useReorder } from "./editor-chrome";
import { RecipeKindPill } from "../../kitchen/recipe-kind";

// The structured editor's priced sections. Every section adds,
// removes and reorders its lines. Prices sit behind a lock per section, locked
// each time the editor opens: locked prices are text Tab skips; unlocking makes
// them inputs. Totals come from the shared pure functions
// (shared/structured-document.ts), in whole cents. The lock and the
// section's total sit at the card's top right (the section's card holds the
// lock); lines are compact rows and tables.

export type PricedProps = {
  context: StructuredContext;
  document: StructuredDocument;
  editable: boolean;
  onChange: (document: StructuredDocument) => void;
  onError: (message: string) => void;
  // The section's prices are locked (text) or unlocked (inputs).
  locked: boolean;
  // The section's summary card sits at its top (no room for the rail).
  summaryInline?: boolean;
  // An option of the proposal is open: its guests (the context's) aren't the lead's.
  option?: boolean;
};
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};

// --- Building blocks ------------------------------------------------------------------

// A state chip that is a button: neutral while locked, a warning once unlocked.
export function PriceLock({ locked, onToggle, section }: { locked: boolean; onToggle: () => void; section: string }) {
  return (
    <button type="button" className={`pill doc-chip price-lock ${locked ? "doc-chip--neutral" : "doc-chip--warning price-lock-open"}`} aria-pressed={!locked}
      aria-label={locked ? `Unlock Prices in ${section}` : `Lock Prices in ${section}`} onClick={onToggle}>
      {locked ? <Lock size={12} aria-hidden /> : <LockOpen size={12} aria-hidden />}
      {locked ? <T id="structured-editor.priced.locked">Prices Locked</T> : <T id="structured-editor.priced.unlocked">Price Unlocked</T>}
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
  // No price reads "No price", locked or as the empty box's placeholder.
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

// A price in a phone row's sheet, a full-width input: read-only
// (with the locked note, PricesLockedNote) while the section's prices are locked.
export function SheetPrice({ label, cents, locked, disabled, onChange, allowEmpty = false }: {
  label: string;
  cents: number | null;
  locked: boolean;
  disabled: boolean;
  onChange: (cents: number | null) => void;
  allowEmpty?: boolean;
}) {
  const noPrice = useCopy("structured-editor.priced.no-price", "No price");
  if (locked) return <input className="price-input" aria-label={label} readOnly value={cents === null ? noPrice : formatCents(cents)} />;
  return <Price label={label} cents={cents} locked={false} disabled={disabled} onChange={onChange} allowEmpty={allowEmpty} />;
}

export function PricesLockedNote() {
  return (
    <p className="doc-sheet-note" role="note">
      <Lock size={12} aria-hidden />{" "}
      <T id="structured-editor.sheet.prices-locked">Prices locked. Unlock prices on the section to change them.</T>
    </p>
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
      <Button type="button" variant="ghost" size="icon" aria-label={`Move ${label} Up`} disabled={!editable || index === 0} onClick={() => onMove(-1)}><ArrowUp size={12} aria-hidden /></Button>
      <Button type="button" variant="ghost" size="icon" aria-label={`Move ${label} Down`} disabled={!editable || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={12} aria-hidden /></Button>
      <Button type="button" variant="destructive-ghost" size="icon" aria-label={`Remove ${label}`} disabled={!editable} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button>
    </span>
  );
}

// Keyboard-driven search: arrows move, Enter picks, Escape closes. `tag`
// sits at the option's right (a dish's Recipe or Menu item pill).
export type SearchOption = { id: string; label: string; hint?: string; added?: boolean; tag?: ReactNode };
// `browse` lists the options before anything is typed (opened by
// focus or Down), with the create entry always last.
export function SearchAdd({ label, placeholder, options, disabled, onPick, createLabel, onCreate, browse = false, autoFocus = false }: {
  label: string;
  placeholder: string;
  options: SearchOption[];
  disabled: boolean;
  onPick: (id: string) => void;
  createLabel?: (typed: string) => ReactNode;
  onCreate?: (typed: string) => void;
  browse?: boolean;
  // Focused as it opens (in a phone's full-screen sheet).
  autoFocus?: boolean;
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
  const entries: { key: string; text: ReactNode; hint?: string; added?: boolean; tag?: ReactNode; run: () => void }[] = [
    ...matches.map((option) => ({ key: option.id, text: option.label, hint: option.hint, added: option.added, tag: option.tag, run: () => { onPick(option.id); close(); } })),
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
        placeholder={placeholder} value={query} disabled={disabled} autoFocus={autoFocus}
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
              {entry.tag && <span className="search-add-tag"> {entry.tag}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const useCatalog = (proposalId: string) =>
  useResource(["structured-catalog", proposalId], () => proposalsApi.structuredCatalog(proposalId), { reference: true });

type PackageItem = FoodPackageCopy["menuItems"][number] & { archived?: boolean };
type DishOptions = StructuredCatalog["menuItems"];

export function PackageDishes({ items, options, editable, onChange }: {
  items: PackageItem[]; options: DishOptions; editable: boolean; onChange: (items: PackageItem[]) => void;
}) {
  const placeholder = useCopy("kitchen.packages.search", "Search menu items");
  const used = new Set(items.map((item) => item.recipeId));
  return <>
    <ol className="package-dishes">
      {items.map((item, index) => <li key={item.recipeId}>
        <span>{item.name}{item.archived && <small className="drink-packages-warn"><T id="kitchen.packages.warning">Archived in the recipe book. Choose another dish.</T></small>}</span>
        {editable && <RowTools label={item.name} index={index} count={items.length} editable
          onMove={(by) => onChange(move(items, index, by))} onRemove={() => onChange(items.filter((_, at) => at !== index))} />}
      </li>)}
    </ol>
    {editable && <SearchAdd label="Add Package Dish" placeholder={placeholder} disabled={items.length >= 300}
      options={options.map((dish) => ({ id: dish.id, label: dish.name, hint: dish.category, tag: <RecipeKindPill kind={dish.kind} />, added: used.has(dish.id) }))}
      onPick={(recipeId) => {
        const dish = options.find((item) => item.id === recipeId);
        if (dish && !used.has(recipeId)) onChange([...items, { recipeId, name: dish.name }]);
      }} />}
  </>;
}

function FoodGroups({ packs, options, editable, locked, guests, onChange }: {
  packs: FoodPackageCopy[]; options: DishOptions; editable: boolean; locked: boolean; guests: number;
  onChange: (packs: FoodPackageCopy[]) => void;
}) {
  const { can } = usePermissions();
  const pick = can("events.write") || can("settings.manage");
  const catalog = useResource(["food-packages"], planningApi.foodPackages, { enabled: editable && pick });
  const available = availableFoodPackages(catalog.data ?? []).filter((pack) => !packs.some((item) => item.id === pack.id));
  const placeholder = useCopy("structured-editor.food.package", "Add a package");
  const [removed, setRemoved] = useState<{ pack: FoodPackageCopy; index: number } | null>(null);
  return <>
    {pick && <div>
      <ErrorText message={catalog.error} />
      <SearchAdd label="Add a Package" placeholder={placeholder} browse disabled={!editable || packs.length >= 50}
        options={available.map(({ id, name }) => ({ id, label: name }))}
        onPick={(id) => {
          const source = available.find((item) => item.id === id);
          if (source) {
            if (removed?.pack.id === id) setRemoved(null);
            onChange([...packs, foodPackageCopySchema.parse(source)]);
          }
        }} />
    </div>}
    {editable && removed && packs.length < 50 && <Button variant="outline" onClick={() => {
      const next = [...packs];
      next.splice(removed.index, 0, removed.pack);
      setRemoved(null);
      onChange(next);
    }}><T id="structured-editor.food.undo" values={{ name: removed.pack.name }}>{"Undo Removal of {name}"}</T></Button>}
    {packs.map((pack, index) => {
      const update = (change: Partial<FoodPackageCopy>) => onChange(packs.map((item) => item === pack ? { ...item, ...change } : item));
      return <fieldset key={pack.id} className="food-group" aria-label={pack.name}>
        <div className="form-actions">
          <input aria-label="Package Name" value={pack.name} disabled={!editable} maxLength={120} onChange={(e) => update({ name: e.target.value })} />
          {editable && <Button variant="ghost" size="icon" aria-label={`Remove Package ${pack.name}`} onClick={() => {
            setRemoved({ pack, index });
            onChange(packs.filter((item) => item !== pack));
          }}><X size={14} /></Button>}
        </div>
        {pack.clientDescription && <span>{pack.clientDescription}</span>}
        <PackageDishes items={pack.menuItems} editable={editable} options={options} onChange={(menuItems) => update({ menuItems })} />
        <div className="form-actions">
          <Price label={`Package Price of ${pack.name}`} cents={pack.priceCents} locked={locked} disabled={!editable} onChange={(priceCents) => update({ priceCents: priceCents ?? 0 })} />
          {!locked && editable && <Dropdown aria-label={`Pricing of ${pack.name}`} value={pack.mode}
            onValueChange={(mode) => update({ mode: mode === "flat" ? "flat" : "per_guest" })}>
            <option value="per_guest"><T id="kitchen.packages.per-guest">Per Guest</T></option>
            <option value="flat"><T id="kitchen.packages.flat">Flat</T></option>
          </Dropdown>}
          {pack.mode === "per_guest" ? <Plural id="structured-editor.food.times" count={guests} values={{ guests }} one="× {guests} guest" other="× {guests} guests" /> : locked && <T id="structured-editor.food.flat">Flat</T>}
          <strong>{formatCents(packageCents(pack, guests))}</strong>
        </div>
      </fieldset>;
    })}
  </>;
}

// --- Catering quote ----------------------------------------------------

export function CateringEditor({ context, document, editable, onChange, onError, locked, summaryInline = false, option = false }: PricedProps) {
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
  const groups = <FoodGroups packs={catering.packages ?? []} options={catalog.data?.menuItems ?? []}
    guests={guests} editable={editable} locked={locked} onChange={(packages) => setCatering({ packages })} />;
  const menuOrder = useReorder(catering.menuItems, editable, (menuItems) => setCatering({ menuItems }));
  const customOrder = useReorder(catering.customItems, editable, (customItems) => setCatering({ customItems }));
  // On a phone each line opens a sheet, and adding a dish opens the
  // search in a full-screen sheet.
  const phone = usePhone();
  const [sheet, setSheet] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  // A menu item's associated rentals go to Rentals, never to the quote.
  const syncRentals = async (menuItems: StructuredDocument["catering"]["menuItems"]) => {
    const withMenu = { ...document, catering: { ...catering, menuItems } };
    onChange(withMenu);
    try {
      const recipeIds = menuItems.flatMap((item) => (item.recipeId ? [item.recipeId] : []));
      const { rentals } = await proposalsApi.structuredRentals(context.proposalId, document.rentals, recipeIds, option ? context.guestCount : undefined);
      onChange({ ...withMenu, rentals });
    } catch (cause) {
      onError((cause as Error).message);
    }
  };
  const added = new Set(catering.menuItems.map((item) => item.recipeId));
  // Recipes and menu items in one list, each with its type pill; the custom
  // item entry stays last.
  const options: SearchOption[] = (catalog.data?.menuItems ?? []).map((recipe) => ({
    id: recipe.id, label: recipe.name, hint: recipe.category, added: added.has(recipe.id), tag: <RecipeKindPill kind={recipe.kind} />,
  }));
  const pick = (id: string) => {
    const recipe = catalog.data?.menuItems.find((one) => one.id === id);
    if (!recipe || added.has(id)) return;
    void syncRentals([...catering.menuItems, { id: newId("menu"), recipeId: recipe.id, name: recipe.name, group: recipe.category }]);
  };
  const saveCustom = () => {
    if (!form) return;
    const price = parseDollars(form.price);
    if (!form.name.trim()) return setFormError("Enter a name.");
    // The price is optional; a blank one is stored as no price.
    if (price === undefined) return setFormError("Enter a price in dollars, or leave it empty.");
    setCatering({ customItems: [...catering.customItems, { id: newId("custom-item"), name: form.name.trim(), priceCents: price, details: form.details.trim() }] });
    setForm(null);
    setFormError("");
  };

  if (phone) {
    const close = () => setSheet(null);
    const menuAt = catering.menuItems.findIndex((item) => item.id === sheet);
    const customAt = catering.customItems.findIndex((item) => item.id === sheet);
    const dish = catering.menuItems[menuAt];
    const custom = catering.customItems[customAt];
    const updateCustom = (change: Partial<StructuredDocument["catering"]["customItems"][number]>) =>
      setCatering({ customItems: catering.customItems.map((one, at) => (at === customAt ? { ...one, ...change } : one)) });
    const customName = custom ? custom.name || `custom item ${customAt + 1}` : "";
    return (
      <div className="priced-section">
        {/* The per-guest price times the guests; the Food total is at the end. */}
        <div className="doc-strip priced-formula">
          <span className="priced-formula-words">
            <Price label="Price Per Guest" cents={catering.perGuestCents} locked={locked} disabled={!editable} allowEmpty onChange={(perGuestCents) => setCatering({ perGuestCents })} />
            {" × "}<Plural id="structured-editor.catering.guests" count={guests} one="{count} guest" other="{count} guests" />
          </span>
          <strong className="doc-strip-end" aria-label="Per Guest Amount">{formatCents(perGuestTotal)}</strong>
        </div>
        <PhoneRowsHead start={<T id="structured-editor.phone.menu-item">Menu Item</T>} end={<T id="structured-editor.phone.course">Course</T>} />
        {!catering.packages?.length && catering.menuItems.length === 0 && <p className="doc-card-hint"><T id="structured-editor.catering.no-menu">No menu items yet.</T></p>}
        <ol className="doc-phone-rows" aria-label="Menu Items">
          {catering.menuItems.map((item) => (
            <PhoneRow key={item.id} name={item.name} label={item.name} end={item.group && <span className="doc-phone-row-under">{item.group}</span>}
              onOpen={editable ? () => setSheet(item.id) : undefined} />
          ))}
        </ol>
        <PhoneAdd disabled={!editable} onClick={() => setSearching(true)}><T id="structured-editor.phone.add-dish">Add a Dish From the Recipe Book</T></PhoneAdd>
        {groups}
        {catering.customItems.length > 0 && (
          <>
            <PhoneRowsHead start={<T id="structured-editor.phone.custom-item">Custom Item</T>} end={<T id="structured-editor.catering.custom.column.price">Price</T>} />
            <ol className="doc-phone-rows" aria-label="Custom Items">
              {catering.customItems.map((item, index) => (
                <PhoneRow key={item.id} name={item.name || "—"} label={item.name || `custom item ${index + 1}`}
                  under={item.details && <span className="doc-row-note">{item.details}</span>}
                  end={<Price label={`Price of ${item.name || `custom item ${index + 1}`}`} cents={item.priceCents} locked disabled onChange={() => undefined} />}
                  onOpen={editable ? () => setSheet(item.id) : undefined} />
              ))}
            </ol>
          </>
        )}
        <PhoneAdd disabled={!editable} onClick={() => { setForm({ name: "", price: "", details: "" }); setFormError(""); }}>
          <T id="structured-editor.phone.add-custom">Add a Custom Item</T>
        </PhoneAdd>
        <PhoneTotal label={<T id="structured-editor.catering.total">Food Total</T>} name="Food total" cents={cateringCents(catering, context.guestCount)} />

        {dish && (
          <RowSheet title={dish.name} description={dish.group || undefined} onClose={close}
            actions={<SheetActions editable={editable} onDone={close}
              move={{ index: menuAt, count: catering.menuItems.length, onMove: (by) => setCatering({ menuItems: move(catering.menuItems, menuAt, by) }) }}
              onRemove={() => { close(); void syncRentals(catering.menuItems.filter((_, at) => at !== menuAt)); }} />} />
        )}
        {custom && (
          <RowSheet title={custom.name || "—"} description={<T id="structured-editor.catering.custom.chip">Custom</T>} onClose={close}
            actions={<SheetActions editable={editable} onDone={close}
              move={{ index: customAt, count: catering.customItems.length, onMove: (by) => setCatering({ customItems: move(catering.customItems, customAt, by) }) }}
              onRemove={() => { close(); setCatering({ customItems: catering.customItems.filter((_, at) => at !== customAt) }); }} />}>
            <SheetField label={<T id="structured-editor.catering.custom.name">Name</T>}>
              <input maxLength={200} value={custom.name} disabled={!editable} onChange={(event) => updateCustom({ name: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.catering.custom.details">Notes</T>}>
              <input maxLength={1000} value={custom.details} disabled={!editable} onChange={(event) => updateCustom({ details: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.catering.custom.price">Price (Optional)</T>}>
              <SheetPrice label={`Price of ${customName}`} cents={custom.priceCents} locked={locked} disabled={!editable} allowEmpty onChange={(priceCents) => updateCustom({ priceCents })} />
            </SheetField>
            {locked && <PricesLockedNote />}
          </RowSheet>
        )}
        {form && (
          <RowSheet title={<T id="structured-editor.phone.new-custom">New Custom Item</T>} onClose={() => setForm(null)}
            actions={
              <>
                <Button variant="outline" onClick={() => setForm(null)}><T id="structured-editor.catering.custom.cancel">Cancel</T></Button>
                <Button onClick={saveCustom}><T id="structured-editor.catering.custom.add">Add Custom Item</T></Button>
              </>
            }>
            <SheetField label={<T id="structured-editor.catering.custom.name">Name</T>}>
              <input aria-label="Custom Item Name" required maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.catering.custom.details">Notes</T>}>
              <input aria-label="Custom Item Notes" maxLength={1000} value={form.details} onChange={(event) => setForm({ ...form, details: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.catering.custom.price">Price (Optional)</T>}>
              <input aria-label="Custom Item Price" inputMode="decimal" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
            </SheetField>
            <ErrorText message={formError} />
          </RowSheet>
        )}
        {searching && (
          <DetailDrawer open sheet="full" onClose={() => setSearching(false)} title={<T id="structured-editor.phone.add-dish">Add a Dish From the Recipe Book</T>}>
            <SearchAdd label="Add Item" placeholder={searchPlaceholder} options={options} disabled={!editable} autoFocus
              onPick={(id) => { pick(id); setSearching(false); }}
              createLabel={(typed) => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.catering.create-custom" values={{ typed }}>{'Create a Custom Item "{typed}"'}</T></>}
              onCreate={(typed) => { setSearching(false); setForm({ name: typed, price: "", details: "" }); setFormError(""); }} />
          </DetailDrawer>
        )}
      </div>
    );
  }

  return (
    <div className="priced-section">
      {/* The per-guest formula with the food total, as one strip. */}
      <div className="doc-strip priced-formula">
        <span className="priced-formula-words">
          <Price label="Price Per Guest" cents={catering.perGuestCents} locked={locked} disabled={!editable} allowEmpty onChange={(perGuestCents) => setCatering({ perGuestCents })} />
          {" "}<T id="structured-editor.catering.per-guest">per guest</T>{" × "}
          <Plural id="structured-editor.catering.guests" count={guests} one="{count} guest" other="{count} guests" />{" = "}
          <strong aria-label="Per Guest Amount">{formatCents(perGuestTotal)}</strong>
          {" + "}<T id="structured-editor.catering.custom-items">custom items</T>{" "}<strong>{formatCents(customTotal)}</strong>
          {!!catering.packages?.length && <T id="structured-editor.food.packages-total" values={{ total: formatCents(catering.packages.reduce((sum, pack) => sum + packageCents(pack, guests), 0)) }}>{" + packages {total}"}</T>}
        </span>
        <span className="doc-strip-end">
          <T id="structured-editor.catering.total">Food Total</T>{" "}<strong aria-label="Food Total">{formatCents(cateringCents(catering, context.guestCount))}</strong>
        </span>
      </div>
      {summaryInline && <FoodSummary context={context} document={document} inline />}

      <p className="doc-label"><T id="structured-editor.catering.menu-items">Menu items · included in the per-guest price · drag to reorder</T></p>
      {!catering.packages?.length && catering.menuItems.length === 0 && <p className="doc-card-hint"><T id="structured-editor.catering.no-menu">No menu items yet.</T></p>}
      <ol className="doc-rows priced-list" aria-label="Menu Items">
        {catering.menuItems.map((item, index) => (
          <li key={item.id} className="doc-row priced-row" {...menuOrder.row(index)}>
            {menuOrder.handle(index, item.name)}
            <span className="doc-row-name priced-name">{item.name}</span>
            <span className="doc-row-end">
              {item.group && <Chip tone="neutral">{item.group}</Chip>}
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${item.name}`} disabled={!editable}
                onClick={() => void syncRentals(catering.menuItems.filter((_, at) => at !== index))}><X size={14} aria-hidden /></Button>
            </span>
          </li>
        ))}
      </ol>

      {catering.customItems.length > 0 && (
        <>
          <p className="doc-label"><T id="structured-editor.catering.custom-heading">Custom items · priced on their own, added on top</T></p>
          {/* Column headings over the custom item rows. */}
          <div className="priced-row-custom priced-custom-columns">
            <span><T id="structured-editor.catering.custom.column.item">Item</T></span>
            <span><T id="structured-editor.catering.custom.column.details">Details</T></span>
            <span><T id="structured-editor.catering.custom.column.price">Price</T></span>
          </div>
          <ol className="doc-rows priced-list" aria-label="Custom Items">
            {catering.customItems.map((item, index) => {
              const update = (change: Partial<typeof item>) => setCatering({ customItems: catering.customItems.map((one, at) => (at === index ? { ...one, ...change } : one)) });
              const name = item.name || `custom item ${index + 1}`;
              return (
                <li key={item.id} className="doc-row doc-row--tinted priced-row priced-row-custom" {...customOrder.row(index)}>
                  {customOrder.handle(index, name)}
                  <input aria-label={`Custom Item ${index + 1} Name`} value={item.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
                  <span className="priced-custom-details">
                    <input aria-label={`Custom Item ${index + 1} Notes`} value={item.details} maxLength={1000} disabled={!editable} onChange={(event) => update({ details: event.target.value })} />
                    <Chip kind="custom"><T id="structured-editor.catering.custom.chip">Custom</T></Chip>
                  </span>
                  <Price label={`Price of ${name}`} cents={item.priceCents} locked={locked} disabled={!editable} allowEmpty onChange={(priceCents) => update({ priceCents })} />
                  <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${name}`} disabled={!editable}
                    onClick={() => setCatering({ customItems: catering.customItems.filter((_, at) => at !== index) })}><X size={14} aria-hidden /></Button>
                </li>
              );
            })}
          </ol>
        </>
      )}

      <SearchAdd label="Add Item" placeholder={searchPlaceholder} options={options} disabled={!editable}
        onPick={pick} createLabel={(typed) => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.catering.create-custom" values={{ typed }}>{'Create a Custom Item "{typed}"'}</T></>}
        onCreate={(typed) => { setForm({ name: typed, price: "", details: "" }); setFormError(""); }} />
      {groups}
      {form && (
        <form className="priced-custom-form" aria-label="Custom Item" noValidate onSubmit={(event) => { event.preventDefault(); saveCustom(); }}>
          <label><T id="structured-editor.catering.custom.name">Name</T>
            <input aria-label="Custom Item Name" required maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </label>
          <label><T id="structured-editor.catering.custom.price">Price (Optional)</T>
            <input aria-label="Custom Item Price" inputMode="decimal" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
          </label>
          <label><T id="structured-editor.catering.custom.details">Notes</T>
            <input aria-label="Custom Item Notes" maxLength={1000} value={form.details} onChange={(event) => setForm({ ...form, details: event.target.value })} />
          </label>
          <ErrorText message={formError} />
          <span className="form-actions">
            <Button type="submit"><T id="structured-editor.catering.custom.add">Add Custom Item</T></Button>
            <Button variant="ghost" shortcut="cancel-editing" data-drops="" onClick={() => setForm(null)}><T id="structured-editor.catering.custom.cancel">Cancel</T></Button>
          </span>
        </form>
      )}
    </div>
  );
}

// How the Food total is worked out, beside the sections (or at the
// top of Catering quote when there is no room).
export function FoodSummary({ context, document, inline = false }: { context: StructuredContext; document: StructuredDocument; inline?: boolean }) {
  const noPrice = useCopy("structured-editor.priced.no-price", "No price");
  const catering = document.catering;
  const guests = context.guestCount ?? 0;
  return (
    <aside className={`doc-summary${inline ? " doc-summary--inline" : ""}`} aria-label="How Food Is Totalled">
      <div className="doc-summary-main">
        <h4><T id="structured-editor.summary.food.title">How Food Is Totalled</T></h4>
        <ul className="doc-summary-lines">
          <li className="doc-summary-line">
            <span><T id="structured-editor.summary.food.per-guest" values={{ price: catering.perGuestCents === null ? noPrice : formatCents(catering.perGuestCents), guests }}>{"Per guest {price} × {guests}"}</T></span>
            <span>{formatCents((catering.perGuestCents ?? 0) * guests)}</span>
          </li>
          {catering.packages?.map((pack) => <li className="doc-summary-line" key={pack.id}><span>{pack.name}</span><span>{formatCents(packageCents(pack, guests))}</span></li>)}
          {catering.customItems.map((item) => (
            <li key={item.id} className="doc-summary-line">
              <span>{item.name}{" "}<T id="structured-editor.summary.food.custom">(custom)</T></span>
              <span>{item.priceCents === null ? noPrice : formatCents(item.priceCents)}</span>
            </li>
          ))}
          <li className="doc-summary-line doc-summary-line--total">
            <span><T id="structured-editor.summary.food.total">Food in the breakdown</T></span>
            <span>{formatCents(cateringCents(catering, context.guestCount))}</span>
          </li>
        </ul>
      </div>
      <p className="doc-summary-note"><T id="structured-editor.summary.food.note">Adding a menu item doesn't change the price; only custom items add to it. Rentals for the menu (chafing dishes, heat lamps) go in Rentals.</T></p>
    </aside>
  );
}

// --- Staffing ----------------------------------------------------------------------

export function StaffingEditor({ document, editable, onChange, locked }: PricedProps) {
  const positionsId = useId();
  const phone = usePhone();
  const [sheet, setSheet] = useState<string | null>(null);
  const lines = document.staffing;
  const set = (staffing: StructuredDocument["staffing"]) => onChange({ ...document, staffing });
  // On a phone, Position with "4 staff × 6 hours × $35.00" under it,
  // the line's total, and "⋯" for its sheet.
  if (phone) {
    const close = () => setSheet(null);
    const at = lines.findIndex((line) => line.id === sheet);
    const open = lines[at];
    const name = open ? open.position || `staffing line ${at + 1}` : "";
    const update = (change: Partial<StructuredDocument["staffing"][number]>) => set(lines.map((one, index) => (index === at ? { ...one, ...change } : one)));
    const add = () => {
      const id = newId("staff");
      set([...lines, { id, position: "", hourlyRateCents: 0, hours: 0, count: 1 }]);
      setSheet(id);
    };
    return (
      <div className="priced-section">
        <ListSuggestions id={positionsId} list="staff_position" />
        {lines.length > 0 && <PhoneRowsHead start={<T id="structured-editor.staffing.position">Position</T>} end={<T id="structured-editor.staffing.total">Total</T>} />}
        <ol className="doc-phone-rows" aria-label="Staffing Lines">
          {lines.map((line, index) => (
            <PhoneRow key={line.id} name={line.position || "—"} label={line.position || `staffing line ${index + 1}`}
              under={(
                <span className="doc-phone-row-under">
                  <Plural id="structured-editor.phone.staff-line" count={line.hours} values={{ count: line.count, hours: line.hours.toLocaleString("en-US", { maximumFractionDigits: 2 }), rate: formatCents(line.hourlyRateCents) }} one="{count} staff × {hours} hour × {rate}" other="{count} staff × {hours} hours × {rate}" />
                </span>
              )}
              end={formatCents(staffingLineCents(line))} onOpen={editable ? () => setSheet(line.id) : undefined} />
          ))}
        </ol>
        <PhoneAdd disabled={!editable || lines.length >= 100} onClick={add}><T id="structured-editor.phone.add-staff">Add a Staff Line</T></PhoneAdd>
        <PhoneTotal label={<T id="structured-editor.staffing.section-total">Staffing Total</T>} name="Staffing total" cents={lines.reduce((sum, line) => sum + staffingLineCents(line), 0)} />
        {open && (
          <RowSheet title={open.position || "—"} description={formatCents(staffingLineCents(open))} onClose={close}
            actions={<SheetActions editable={editable} onDone={close}
              move={{ index: at, count: lines.length, onMove: (by) => set(move(lines, at, by)) }}
              onRemove={() => { close(); set(lines.filter((_, index) => index !== at)); }} />}>
            <SheetField label={<T id="structured-editor.staffing.position">Position</T>}>
              <input list={positionsId} value={open.position} maxLength={200} disabled={!editable} onChange={(event) => update({ position: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.staffing.rate">Hourly Rate</T>}>
              <SheetPrice label={`Hourly Rate for ${name}`} cents={open.hourlyRateCents} locked={locked} disabled={!editable} onChange={(cents) => update({ hourlyRateCents: cents ?? 0 })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.staffing.hours">Staff Hours</T>}>
              <NumberInput label={`Staff Hours for ${name}`} value={open.hours} disabled={!editable} onChange={(hours) => update({ hours })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.staffing.count"># of staff</T>}>
              <NumberInput label={`Number of Staff for ${name}`} value={open.count} disabled={!editable} onChange={(count) => update({ count: Math.round(count) })} />
            </SheetField>
            {locked && <PricesLockedNote />}
          </RowSheet>
        )}
      </div>
    );
  }
  return (
    <div className="priced-section">
      <ListSuggestions id={positionsId} list="staff_position" />
      {lines.length > 0 && (
        <table className="doc-table doc-table--striped priced-table" aria-label="Staffing Lines">
          <thead><tr>
            <th><T id="structured-editor.staffing.position">Position</T></th>
            <th><T id="structured-editor.staffing.rate">Hourly Rate</T></th>
            <th><T id="structured-editor.staffing.hours">Staff Hours</T></th>
            <th><T id="structured-editor.staffing.count"># of staff</T></th>
            <th className="doc-table-number"><T id="structured-editor.staffing.total">Total</T></th>
            <th />
          </tr></thead>
          <tbody>
            {lines.map((line, index) => {
              const update = (change: Partial<typeof line>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
              const name = line.position || `staffing line ${index + 1}`;
              return (
                <tr key={line.id}>
                  <td><input aria-label={`Position ${index + 1}`} list={positionsId} value={line.position} maxLength={200} disabled={!editable} onChange={(event) => update({ position: event.target.value })} /></td>
                  <td><Price label={`Hourly Rate for ${name}`} cents={line.hourlyRateCents} locked={locked} disabled={!editable} onChange={(cents) => update({ hourlyRateCents: cents ?? 0 })} /></td>
                  <td><NumberInput label={`Staff Hours for ${name}`} value={line.hours} disabled={!editable} onChange={(hours) => update({ hours })} /></td>
                  <td><NumberInput label={`Number of Staff for ${name}`} value={line.count} disabled={!editable} onChange={(count) => update({ count: Math.round(count) })} /></td>
                  <td className="doc-table-number">{formatCents(staffingLineCents(line))}</td>
                  <td className="doc-table-tools"><RowTools label={name} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <span className="priced-section-actions">
        <Button variant="outline" disabled={!editable || lines.length >= 100}
          onClick={() => set([...lines, { id: newId("staff"), position: "", hourlyRateCents: 0, hours: 0, count: 1 }])}>
          <Plus size={14} aria-hidden /><T id="structured-editor.staffing.add">Add Staffing Line</T>
        </Button>
      </span>
    </div>
  );
}

// --- Rentals ------------------------------------------------------------------------

export function RentalsEditor({ context, document, editable, onChange, locked }: PricedProps) {
  const catalog = useCatalog(context.proposalId);
  const searchPlaceholder = useCopy("structured-editor.rentals.search.placeholder", "Search the Master Inventory");
  const phone = usePhone();
  const [sheet, setSheet] = useState<string | null>(null);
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
  // On a phone, the item with its details under it, the line's
  // total, and "⋯" for its sheet.
  if (phone) {
    const close = () => setSheet(null);
    const at = lines.findIndex((line) => line.id === sheet);
    const open = lines[at];
    const update = (change: Partial<RentalLine>) => set(lines.map((one, index) => (index === at ? { ...one, ...change } : one)));
    return (
      <div className="priced-section">
        <p className="doc-card-hint"><T id="structured-editor.rentals.linked">The event's linked inventory items: saving the version updates them.</T></p>
        {lines.length > 0 && <PhoneRowsHead start={<T id="structured-editor.rentals.item">Rental Item</T>} end={<T id="structured-editor.rentals.total">Total</T>} />}
        <ol className="doc-phone-rows" aria-label="Rental Lines">
          {lines.map((line) => (
            <PhoneRow key={line.id} name={line.item} label={line.item}
              under={(line.details || line.source === "associated") && (
                <span className="doc-phone-row-under">
                  {line.details && <span className="doc-row-note">{line.details}</span>}
                  {line.source === "associated" && <small className="muted"> <T id="structured-editor.rentals.associated">from the menu</T></small>}
                </span>
              )}
              end={formatCents(rentalLineCents(line))} onOpen={editable ? () => setSheet(line.id) : undefined} />
          ))}
        </ol>
        <SearchAdd label="Add Rental" placeholder={searchPlaceholder} options={options} disabled={!editable} onPick={pick} />
        <PhoneTotal label={<T id="structured-editor.rentals.section-total">Rentals Total</T>} name="Rentals total" cents={lines.reduce((sum, line) => sum + rentalLineCents(line), 0)} />
        {open && (
          <RowSheet title={open.item} description={formatCents(rentalLineCents(open))} onClose={close}
            actions={<SheetActions editable={editable} onDone={close}
              move={{ index: at, count: lines.length, onMove: (by) => set(move(lines, at, by)) }}
              onRemove={() => { close(); set(lines.filter((_, index) => index !== at)); }} />}>
            <SheetField label={<T id="structured-editor.rentals.details">Details</T>}>
              <input value={open.details} maxLength={500} disabled={!editable} onChange={(event) => update({ details: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.rentals.unit-price">Unit Price</T>}>
              <SheetPrice label={`Unit Price of ${open.item}`} cents={open.unitPriceCents} locked={locked} disabled={!editable} onChange={(cents) => update({ unitPriceCents: cents ?? 0 })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.rentals.qty">Qty</T>}>
              <NumberInput label={`Quantity of ${open.item}`} value={open.quantity} disabled={!editable} onChange={(quantity) => update({ quantity })} />
            </SheetField>
            {locked && <PricesLockedNote />}
          </RowSheet>
        )}
      </div>
    );
  }
  return (
    <div className="priced-section">
      <p className="doc-card-hint"><T id="structured-editor.rentals.linked">The event's linked inventory items: saving the version updates them.</T></p>
      {lines.length > 0 && (
        <table className="doc-table doc-table--striped priced-table" aria-label="Rental Lines">
          <thead><tr>
            <th><T id="structured-editor.rentals.item">Rental Item</T></th>
            <th><T id="structured-editor.rentals.details">Details</T></th>
            <th><T id="structured-editor.rentals.unit-price">Unit Price</T></th>
            <th><T id="structured-editor.rentals.qty">Qty</T></th>
            <th className="doc-table-number"><T id="structured-editor.rentals.total">Total</T></th>
            <th />
          </tr></thead>
          <tbody>
            {lines.map((line, index) => {
              const update = (change: Partial<RentalLine>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
              return (
                <tr key={line.id}>
                  <td>{line.item}{line.source === "associated" && <small className="muted"> · <T id="structured-editor.rentals.associated">from the menu</T></small>}</td>
                  <td><input aria-label={`Details for ${line.item}`} value={line.details} maxLength={500} disabled={!editable} onChange={(event) => update({ details: event.target.value })} /></td>
                  <td><Price label={`Unit Price of ${line.item}`} cents={line.unitPriceCents} locked={locked} disabled={!editable} onChange={(cents) => update({ unitPriceCents: cents ?? 0 })} /></td>
                  <td><NumberInput label={`Quantity of ${line.item}`} value={line.quantity} disabled={!editable} onChange={(quantity) => update({ quantity })} /></td>
                  <td className="doc-table-number">{formatCents(rentalLineCents(line))}</td>
                  <td className="doc-table-tools"><RowTools label={line.item} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <SearchAdd label="Add Rental" placeholder={searchPlaceholder} options={options} disabled={!editable} onPick={pick} />
    </div>
  );
}

// --- Fees ----------------------------------------------------------------------------------

export function FeesEditor({ document, editable, onChange, locked }: PricedProps) {
  const phone = usePhone();
  const [sheet, setSheet] = useState<string | null>(null);
  const lines = document.fees;
  const set = (fees: StructuredDocument["fees"]) => onChange({ ...document, fees });
  const addFee = () => {
    const id = newId("fee");
    set([...lines, { id, name: "Delivery fee", amountCents: 0 }]);
    return id;
  };
  // On a phone, each fee's name and amount, and "⋯" for its sheet.
  if (phone) {
    const close = () => setSheet(null);
    const at = lines.findIndex((line) => line.id === sheet);
    const open = lines[at];
    const name = open ? open.name || `fee ${at + 1}` : "";
    const update = (change: Partial<StructuredDocument["fees"][number]>) => set(lines.map((one, index) => (index === at ? { ...one, ...change } : one)));
    return (
      <div className="priced-section">
        <ol className="doc-phone-rows" aria-label="Fee Lines">
          {lines.map((line, index) => (
            <PhoneRow key={line.id} name={line.name || "—"} label={line.name || `fee ${index + 1}`} end={formatCents(line.amountCents)}
              onOpen={editable ? () => setSheet(line.id) : undefined} />
          ))}
        </ol>
        <PhoneAdd disabled={!editable || lines.length >= 50} onClick={() => setSheet(addFee())}><T id="structured-editor.fees.add">Add Fee Line</T></PhoneAdd>
        {open && (
          <RowSheet title={open.name || "—"} onClose={close}
            actions={<SheetActions editable={editable} onDone={close}
              move={{ index: at, count: lines.length, onMove: (by) => set(move(lines, at, by)) }}
              onRemove={() => { close(); set(lines.filter((_, index) => index !== at)); }} />}>
            <SheetField label={<T id="structured-editor.phone.fee-name">Name</T>}>
              <input value={open.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
            </SheetField>
            <SheetField label={<T id="structured-editor.phone.amount">Amount</T>}>
              <SheetPrice label={`Amount of ${name}`} cents={open.amountCents} locked={locked} disabled={!editable} onChange={(cents) => update({ amountCents: cents ?? 0 })} />
            </SheetField>
            {locked && <PricesLockedNote />}
          </RowSheet>
        )}
      </div>
    );
  }
  return (
    <div className="priced-section">
      {lines.length > 0 && (
        <ol className="doc-rows priced-list">
          {lines.map((line, index) => {
            const update = (change: Partial<typeof line>) => set(lines.map((one, at) => (at === index ? { ...one, ...change } : one)));
            const name = line.name || `fee ${index + 1}`;
            return (
              <li key={line.id} className="doc-row priced-row">
                <input aria-label={`Fee ${index + 1} Name`} value={line.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
                <Price label={`Amount of ${name}`} cents={line.amountCents} locked={locked} disabled={!editable} onChange={(cents) => update({ amountCents: cents ?? 0 })} />
                <RowTools label={name} index={index} count={lines.length} editable={editable} onMove={(by) => set(move(lines, index, by))} onRemove={() => set(lines.filter((_, at) => at !== index))} />
              </li>
            );
          })}
        </ol>
      )}
      <span className="priced-section-actions">
        <Button variant="outline" disabled={!editable || lines.length >= 50} onClick={() => set([...lines, { id: newId("fee"), name: "Delivery fee", amountCents: 0 }])}>
          <Plus size={14} aria-hidden /><T id="structured-editor.fees.add">Add Fee Line</T>
        </Button>
      </span>
    </div>
  );
}

// --- Estimated breakdown ---------------------------------------------------

const typeLabels: Record<Adjustment["type"], string> = { fee: "Fee", discount: "Discount", tax: "Tax" };

export function BreakdownEditor({ block, context, document, editable, onChange }: Omit<PricedProps, "locked"> & { block: BlockOf<"breakdown"> }) {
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
      <table className="doc-table priced-table" aria-label="Estimated Breakdown">
        <tbody>
          {breakdown.sections.map((row) => (
            <tr key={row.key} className="breakdown-section"><th scope="row">{row.label}</th><td colSpan={4} /><td>{formatCents(row.cents)}</td><td /></tr>
          ))}
          <tr className="breakdown-subtotal">
            <th scope="row"><T id="structured-editor.breakdown.before-fees">Total Before Fees</T></th><td colSpan={4} />
            <td aria-label="Total Before Fees">{formatCents(breakdown.beforeFeesCents)}</td><td />
          </tr>
          {adjustments.map((row, index) => {
            const update = (change: Partial<Adjustment>) => set(adjustments.map((one, at) => (at === index ? { ...one, ...change } as Adjustment : one)));
            const name = row.label || `adjustment ${index + 1}`;
            const amountText = typed.current[row.id] ?? (row.mode === "percent" ? String(row.amount) : (row.amount / 100).toFixed(2));
            return (
              <tr key={row.id}>
                <td><input aria-label={`Adjustment ${index + 1} Label`} value={row.label} maxLength={100} disabled={!editable} onChange={(event) => update({ label: event.target.value })} /></td>
                <td>
                  <Dropdown aria-label={`Kind of ${name}`} value={row.type} disabled={!editable} onChange={(event) => update({ type: event.target.value as Adjustment["type"] })}>
                    {adjustmentTypes.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
                  </Dropdown>
                </td>
                <td>
                  <Dropdown aria-label={`Amount Type of ${name}`} value={row.mode} disabled={!editable}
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
                <td aria-label={`${name} Amount`}>{formatCents(amounts.get(row.id) ?? 0)}</td>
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
        <Button variant="outline" disabled={!editable || adjustments.length >= 20} onClick={() => add("discount")}><Plus size={14} aria-hidden /><T id="structured-editor.breakdown.add-discount">Add Discount</T></Button>
        <Button variant="outline" disabled={!editable || adjustments.length >= 20} onClick={() => add("fee")}><Plus size={14} aria-hidden /><T id="structured-editor.breakdown.add-fee">Add Fee</T></Button>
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
      <summary aria-label={`Applies to, for ${name}`}>{value === "all" ? <T id="structured-editor.breakdown.applies-all">All Sections</T> : value.map((section) => breakdownLabels[section]).join(", ")}</summary>
      {pricedSections.map((section) => (
        <label key={section}>
          <RoundCheck checked={picked.includes(section)} disabled={disabled} onChange={() => toggle(section)} aria-label={`${name} Applies to ${breakdownLabels[section]}`} />
          {breakdownLabels[section]}
        </label>
      ))}
    </details>
  );
}
