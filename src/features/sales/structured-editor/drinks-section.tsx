import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import {
  drinkPackagePriceCents,
  drinkTypeLabels,
  type CustomDrinkPackage,
  type DrinkPricing,
  type EventDrinksValue,
} from "../../../../shared/drinks";
import { formatCents } from "../../../../shared/proposal-pricing";
import { drinksTotalCents, type DrinkPackageCopy, type StructuredDocument } from "../../../../shared/structured-document";
import { counted } from "../../../../shared/plural";
import { Plural, T, useCopy } from "../../../app/copy";
import { Button, DetailDrawer } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { proposalsApi } from "../../../services/proposals";
import { CustomDrinkPackageForm } from "../../events/event-drinks-custom";
import { NumberInput, Price, PricesLockedNote, SearchAdd, SheetPrice, useCatalog, type PricedProps, type SearchOption } from "./priced-sections";
import { PhoneAdd, PhoneRow, PhoneRowsHead, PhoneTotal, RowSheet, SheetActions, SheetField } from "./editor-chrome";

// The structured editor's Drinks section. It reads and writes the
// event's drinks (the Drinks tab): the packages picked from Settings
// with this event's changes, and custom packages made for this event.
// Each change is worked out by the server as the card does it
// (POST …/structured/drinks); saving the version writes the event's drinks,
// and the version keeps its own copy (document.drinks). Prices sit behind the
// section's price lock; a package's price comes from the shared price function.
// The total and the lock sit at the card's top right; each package
// is a card (name, type and price; the price formula; the drinks).

const emptyDrinks: EventDrinksValue = { packages: [], extras: [], custom: [] };
const CREATE = "create-custom";
const hours = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

// "$10.00 per guest" for the search's price summary.
function priceSummary(pricing: DrinkPricing): string {
  if (pricing.priceCents === null) return "No price yet";
  const price = formatCents(pricing.priceCents);
  switch (pricing.mode) {
    case "per_guest": return `${price} per guest`;
    case "per_serving_hourly": return `${price} per serving · ${counted(pricing.servingsPerGuestPerHour, "serving")}/hr`;
    case "per_serving": return `${price} per serving · ${pricing.servingsPerGuest} per guest`;
    case "single": return `${price} for the package`;
  }
}

export function DrinksEditor({ context, document, editable, onChange, onError, locked, summaryInline = false, option = false }: PricedProps) {
  const [creating, setCreating] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  // On a phone each package opens a sheet, and adding one opens the
  // search in a full-screen sheet.
  const phone = usePhone();
  const [sheet, setSheet] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const catalog = useCatalog(context.proposalId);
  const placeholder = useCopy("structured-editor.drinks.search.placeholder", "Search drink packages");
  const value = document.eventDrinks ?? emptyDrinks;
  const guests = context.guestCount ?? 0;
  const latest = useRef(document);
  latest.current = document;

  // The section as the Drinks tab works it out for these drinks.
  const sync = async (next: EventDrinksValue) => {
    setSyncing(true);
    try {
      const { drinks } = await proposalsApi.structuredDrinks(context.proposalId, next, option ? context.guestCount : undefined);
      onChange({ ...latest.current, eventDrinks: next, drinks });
      onError("");
    } catch (cause) {
      onError((cause as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  // The event's guests or hours changed in the fields above: work the prices
  // out again (only a real change marks the draft changed). An option's guests
  // change together with its prices (documentForGuests).
  const eventKey = option ? "" : `${guests}|${JSON.stringify(context.values)}`;
  const seenKey = useRef(eventKey);
  useEffect(() => {
    if (seenKey.current === eventKey) return;
    seenKey.current = eventKey;
    const current = latest.current;
    if (!current.eventDrinks || !current.drinks.length) return;
    void proposalsApi.structuredDrinks(context.proposalId, current.eventDrinks).then(({ drinks }) => {
      if (JSON.stringify(drinks) !== JSON.stringify(latest.current.drinks)) onChange({ ...latest.current, drinks });
    }).catch(() => undefined);
  }, [eventKey, context.proposalId, onChange]);

  // A price or servings change: worked out here with the shared price function.
  const setPricing = (pack: DrinkPackageCopy, pricing: DrinkPricing) => {
    const nextValue: EventDrinksValue = pack.custom
      ? { ...value, custom: value.custom.map((each) => (each.id === pack.packageId ? { ...each, pricing } : each)) }
      : {
        ...value,
        packages: value.packages.map((each) => (each.packageId === pack.packageId
          ? { ...each, priceCents: pricing.priceCents, ...(pricing.mode === "per_serving_hourly" && { servingsPerGuestPerHour: pricing.servingsPerGuestPerHour }) }
          : each)),
      };
    const priceCents = drinkPackagePriceCents(pricing, { guests, barHours: pack.barHours }) ?? 0;
    onChange({ ...document, eventDrinks: nextValue, drinks: document.drinks.map((each) => (each.id === pack.id ? { ...each, pricing, priceCents } : each)) });
  };

  const removePackage = (pack: DrinkPackageCopy) => void sync(pack.custom
    ? { ...value, custom: value.custom.filter((each) => each.id !== pack.packageId) }
    : { ...value, packages: value.packages.filter((each) => each.packageId !== pack.packageId) });

  // A line off this event only: a catalog package's item or menu item is
  // listed as removed on the event; a custom package loses the line.
  const removeLine = (pack: DrinkPackageCopy, ref: string) => {
    const [kind, key] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
    if (pack.custom) {
      const custom = value.custom.map((each) => (each.id !== pack.packageId ? each : {
        ...each,
        lines: each.lines.filter((line, index) =>
          !(kind === "bar" && line.kind === "bar" && line.itemId === key)
          && !(kind === "menu" && line.kind === "menu" && line.recipeId === key)
          && !(kind === "custom" && line.kind === "custom" && String(index) === key)),
      }));
      return void sync({ ...value, custom });
    }
    if (kind !== "bar" && kind !== "menu") return;
    void sync({
      ...value,
      packages: value.packages.map((each) => {
        if (each.packageId !== pack.packageId || each.removed.includes(key)) return each;
        const quantities = { ...each.quantities };
        delete quantities[key];
        return { ...each, quantities, removed: [...each.removed, key] };
      }),
    });
  };

  const onEvent = new Set(value.packages.map((each) => each.packageId));
  const options: SearchOption[] = [
    ...(catalog.data?.drinkPackages ?? []).map((pack) => ({
      id: pack.id,
      label: pack.name,
      hint: `${drinkTypeLabels[pack.type]} · ${priceSummary(pack.pricing)}`,
      added: onEvent.has(pack.id),
    })),
  ];
  const pick = (id: string) => {
    if (id === CREATE) return setCreating("");
    if (onEvent.has(id) || syncing) return;
    void sync({ ...value, packages: [...value.packages, { packageId: id, quantities: {}, removed: [] }] });
  };
  const addCustom = async (pack: CustomDrinkPackage) => {
    await sync({ ...value, custom: [...value.custom, pack] });
    setCreating(null);
    setAdding(false);
  };
  if (phone) {
    const close = () => setSheet(null);
    const open = document.drinks.find((pack) => pack.id === sheet);
    const pricing = open?.pricing;
    return (
      <div className="priced-section drinks-section">
        {document.drinks.length === 0
          ? <p className="doc-card-hint"><T id="structured-editor.drinks.none">No drink packages yet.</T></p>
          : <PhoneRowsHead start={<T id="structured-editor.phone.package">Package</T>} end={<T id="structured-editor.phone.price">Price</T>} />}
        <ol className="doc-phone-rows" aria-label="Drink Packages">
          {document.drinks.map((pack) => (
            <PhoneRow key={pack.id} name={pack.name} label={pack.name}
              under={pack.lines.length > 0 && <span className="doc-row-note">{pack.lines.join(" · ")}</span>}
              end={<span aria-label={`${pack.name} Price`}>{formatCents(pack.priceCents)}</span>}
              onOpen={editable ? () => setSheet(pack.id) : undefined} />
          ))}
        </ol>
        <PhoneAdd disabled={!editable} onClick={() => setAdding(true)}><T id="structured-editor.phone.add-drinks">Add a Drink Package</T></PhoneAdd>
        <PhoneTotal label={<T id="structured-editor.phone.drinks-total">Drinks Total</T>} name="Drinks total" cents={drinksTotalCents(document.drinks)} />
        {open && (
          <RowSheet title={open.name}
            description={open.alcoholic ? <T id="structured-editor.drinks.type.alcoholic">Alcoholic</T> : <T id="structured-editor.drinks.type.non-alcoholic">Non-Alcoholic</T>}
            onClose={close}
            actions={<SheetActions editable={editable && !syncing} onDone={close} onRemove={() => { close(); removePackage(open); }} />}>
            {pricing && (
              <>
                <SheetField label={<T id="structured-editor.phone.price">Price</T>}>
                  <SheetPrice label={`${open.name} Unit Price`} cents={pricing.priceCents} locked={locked} disabled={!editable} allowEmpty
                    onChange={(priceCents) => setPricing(open, { ...pricing, priceCents })} />
                </SheetField>
                {pricing.mode === "per_serving_hourly" && (
                  <SheetField label={<T id="structured-editor.phone.servings-hourly">Servings Per Guest Per Hour</T>}>
                    <NumberInput label={`${open.name} Servings Per Guest Per Hour`} value={pricing.servingsPerGuestPerHour} disabled={!editable}
                      onChange={(servings) => { if (servings > 0) setPricing(open, { ...pricing, servingsPerGuestPerHour: servings }); }} />
                  </SheetField>
                )}
                {pricing.mode === "per_serving" && (
                  <SheetField label={<T id="structured-editor.phone.servings">Servings Per Guest</T>}>
                    <NumberInput label={`${open.name} Servings Per Guest`} value={pricing.servingsPerGuest} disabled={!editable}
                      onChange={(servings) => { if (servings > 0) setPricing(open, { ...pricing, servingsPerGuest: servings }); }} />
                  </SheetField>
                )}
                {locked && <PricesLockedNote />}
              </>
            )}
            {open.lines.length > 0 && (
              <ul className="doc-sheet-list" aria-label={`${open.name} Drinks`}>
                {open.lines.map((line, index) => (
                  <li key={open.lineRefs[index] ?? `${index}:${line}`}>
                    <span>{line}</span>
                    {open.lineRefs[index] && (
                      <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${line} From ${open.name}`} disabled={!editable || syncing}
                        onClick={() => removeLine(open, open.lineRefs[index])}><X size={14} aria-hidden /></Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </RowSheet>
        )}
        {adding && (
          <DetailDrawer open sheet="full" onClose={() => { setAdding(false); setCreating(null); }}
            title={<T id="structured-editor.phone.add-drinks">Add a Drink Package</T>}>
            {creating === null ? (
              <SearchAdd label="Add Drink Package" placeholder={placeholder} options={options} disabled={!editable} browse autoFocus
                onPick={(id) => { pick(id); if (id !== CREATE) setAdding(false); }}
                createLabel={() => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.drinks.create-custom">Create a Custom Package</T></>}
                onCreate={(typed) => setCreating(typed)} />
            ) : (
              <div className="drinks-custom">
                <h4><T id="structured-editor.drinks.custom-title">Custom Package · This Event</T></h4>
                <CustomDrinkPackageForm startOpen initialName={creating} onClose={() => setCreating(null)} onAdd={addCustom}
                  barItems={catalog.data?.barItems ?? []} menuItems={catalog.data?.drinkMenuItems ?? []} />
              </div>
            )}
          </DetailDrawer>
        )}
      </div>
    );
  }
  return (
    <div className="priced-section drinks-section">
      {document.drinks.length === 0
        ? <p className="doc-card-hint"><T id="structured-editor.drinks.none">No drink packages yet.</T></p>
        : <p className="doc-card-hint"><T id="structured-editor.drinks.hint">One list for you. The client version splits it into Non-Alcoholic Drinks and Alcohol Package by each package's type.</T></p>}
      {summaryInline && <DrinksSummary document={document} inline />}
      <ol className="drink-cards">
        {document.drinks.map((pack) => (
          <li key={pack.id} className="drink-card" aria-label={pack.name}>
            <div className="drink-card-head">
              <strong className="drink-card-name">{pack.name}</strong>
              <span className={`pill drink-type-tag ${pack.alcoholic ? "drink-type-alcoholic" : "drink-type-non-alcoholic"}`}>
                {pack.alcoholic ? <T id="structured-editor.drinks.type.alcoholic">Alcoholic</T> : <T id="structured-editor.drinks.type.non-alcoholic">Non-Alcoholic</T>}
              </span>
              {pack.custom && <span className="pill doc-chip structured-kind-custom"><T id="structured-editor.drinks.custom-label">Custom · This Event</T></span>}
              <span className="drink-card-price" aria-label={`${pack.name} Price`}>{formatCents(pack.priceCents)}</span>
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${pack.name}`} disabled={!editable || syncing} onClick={() => removePackage(pack)}>
                <X size={14} aria-hidden />
              </Button>
            </div>
            {pack.pricing && (
              <DrinkFormula pack={pack} pricing={pack.pricing} guests={guests} locked={locked} disabled={!editable}
                onPricing={(pricing) => setPricing(pack, pricing)} />
            )}
            {pack.lines.length > 0 && (
              <ul className="drink-lines" aria-label={`${pack.name} Drinks`}>
                {pack.lines.map((line, index) => (
                  <li key={pack.lineRefs[index] ?? `${index}:${line}`}>
                    <span>{line}</span>
                    {pack.lineRefs[index] && (
                      <Button variant="ghost" size="icon" aria-label={`Remove ${line} From ${pack.name}`} disabled={!editable || syncing}
                        onClick={() => removeLine(pack, pack.lineRefs[index])}><X size={12} aria-hidden /></Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {creating === null ? (
        <SearchAdd label="Add Drink Package" placeholder={placeholder} options={options} disabled={!editable} browse
          onPick={pick}
          createLabel={() => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.drinks.create-custom">Create a Custom Package</T></>}
          onCreate={(typed) => setCreating(typed)} />
      ) : (
        <div className="drinks-custom">
          <h4><T id="structured-editor.drinks.custom-title">Custom Package · This Event</T></h4>
          <CustomDrinkPackageForm startOpen initialName={creating} onClose={() => setCreating(null)} onAdd={addCustom}
            barItems={catalog.data?.barItems ?? []} menuItems={catalog.data?.drinkMenuItems ?? []} />
        </div>
      )}
    </div>
  );
}

// How the Drinks section prints, beside the sections (or at the top
// of Drinks when there is no room): the packages by type.
export function DrinksSummary({ document, inline = false }: { document: StructuredDocument; inline?: boolean }) {
  const line = (alcoholic: boolean) => document.drinks.filter((pack) => pack.alcoholic === alcoholic)
    .map((pack) => `${pack.name} · ${formatCents(pack.priceCents)}`).join(", ") || "—";
  return (
    <aside className={`doc-summary${inline ? " doc-summary--inline" : ""}`} aria-label="How Drinks Print">
      <div className="doc-summary-main">
        <h4><T id="structured-editor.summary.drinks.title">How Drinks Print</T></h4>
        <ul className="doc-summary-lines">
          <li className="doc-summary-chips">
            <span className="pill drink-type-non-alcoholic"><T id="structured-editor.summary.drinks.non-alcoholic">Non-Alcoholic Drinks</T></span>
            <span>{line(false)}</span>
          </li>
          <li className="doc-summary-chips">
            <span className="pill drink-type-alcoholic"><T id="structured-editor.summary.drinks.alcoholic">Alcohol Package</T></span>
            <span>{line(true)}</span>
          </li>
        </ul>
      </div>
      <p className="doc-summary-note"><T id="structured-editor.summary.drinks.note">Several packages of either type can be added. A custom package keeps only the drink names for this event.</T></p>
    </aside>
  );
}

// The pricing formula in words with its numbers; the price is an input only
// while the section's prices are unlocked.
function DrinkFormula({ pack, pricing, guests, locked, disabled, onPricing }: {
  pack: DrinkPackageCopy;
  pricing: DrinkPricing;
  guests: number;
  locked: boolean;
  disabled: boolean;
  onPricing: (pricing: DrinkPricing) => void;
}) {
  const price = (
    <Price label={`${pack.name} Unit Price`} cents={pricing.priceCents} locked={locked} disabled={disabled} allowEmpty
      onChange={(priceCents) => onPricing({ ...pricing, priceCents })} />
  );
  let words: ReactNode;
  switch (pricing.mode) {
    case "per_guest":
      words = <>{price}<Plural id="structured-editor.drinks.formula.per-guest" count={guests} values={{ guests }} one=" per guest × {guests} guest" other=" per guest × {guests} guests" /></>;
      break;
    case "per_serving_hourly":
      words = (
        <>
          {price}<T id="structured-editor.drinks.formula.per-serving">{" per serving × "}</T>
          <NumberInput label={`${pack.name} Servings Per Guest Per Hour`} value={pricing.servingsPerGuestPerHour} disabled={disabled}
            onChange={(servings) => { if (servings > 0) onPricing({ ...pricing, servingsPerGuestPerHour: servings }); }} />
          <T id="structured-editor.drinks.formula.servings-hour">{" servings/hr × "}</T>
          <Plural id="structured-editor.catering.guests" count={guests} one="{count} guest" other="{count} guests" />
          {" × "}<Plural id="structured-editor.drinks.formula.hours" count={pack.barHours} values={{ count: hours(pack.barHours) }} one="{count} hr" other="{count} hrs" />
        </>
      );
      break;
    case "per_serving":
      words = (
        <>
          {price}<T id="structured-editor.drinks.formula.per-serving">{" per serving × "}</T>
          <NumberInput label={`${pack.name} Servings Per Guest`} value={pricing.servingsPerGuest} disabled={disabled}
            onChange={(servings) => { if (servings > 0) onPricing({ ...pricing, servingsPerGuest: servings }); }} />
          <Plural id="structured-editor.drinks.formula.servings" count={guests} values={{ guests }} one=" servings per guest × {guests} guest" other=" servings per guest × {guests} guests" />
        </>
      );
      break;
    case "single":
      words = <>{price}<T id="structured-editor.drinks.formula.single">{" for the package"}</T></>;
      break;
  }
  return <p className="priced-formula drink-formula">{words}</p>;
}
