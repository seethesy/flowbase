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
import { drinksTotalCents, type DrinkPackageCopy } from "../../../../shared/structured-document";
import { T, useCopy } from "../../../app/copy";
import { Button } from "../../../components/shared";
import { proposalsApi } from "../../../services/proposals";
import { CustomDrinkPackageForm } from "../../events/event-drinks-custom";
import { NumberInput, Price, PriceLock, SearchAdd, useCatalog, type PricedProps, type SearchOption } from "./priced-sections";

// The structured editor's Drinks section. It reads and writes the
// event's drinks (the Drinks card): the packages picked from Settings
// with this event's changes, and custom packages made for this event.
// Each change is worked out by the server as the card does it
// (POST …/structured/drinks); saving the version writes the event's drinks,
// and the version keeps its own copy (document.drinks). Prices sit behind the
// section's price lock; a package's price comes from the shared price function.

const emptyDrinks: EventDrinksValue = { packages: [], extras: [], custom: [] };
const CREATE = "create-custom";
const hours = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

// "$10.00 per guest" for the search's price summary.
function priceSummary(pricing: DrinkPricing): string {
  if (pricing.priceCents === null) return "No price yet";
  const price = formatCents(pricing.priceCents);
  switch (pricing.mode) {
    case "per_guest": return `${price} per guest`;
    case "per_serving_hourly": return `${price} per serving · ${pricing.servingsPerGuestPerHour} servings/hr`;
    case "per_serving": return `${price} per serving · ${pricing.servingsPerGuest} per guest`;
    case "single": return `${price} for the package`;
  }
}

export function DrinksEditor({ context, document, editable, onChange, onError }: PricedProps) {
  const [locked, setLocked] = useState(true);
  const [creating, setCreating] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const catalog = useCatalog(context.proposalId);
  const placeholder = useCopy("structured-editor.drinks.search.placeholder", "Search drink packages");
  const value = document.eventDrinks ?? emptyDrinks;
  const guests = context.guestCount ?? 0;
  const latest = useRef(document);
  latest.current = document;

  // The section as the Drinks card works it out for these drinks.
  const sync = async (next: EventDrinksValue) => {
    setSyncing(true);
    try {
      const { drinks } = await proposalsApi.structuredDrinks(context.proposalId, next);
      onChange({ ...latest.current, eventDrinks: next, drinks });
      onError("");
    } catch (cause) {
      onError((cause as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  // The event's guests or hours changed in the fields above: work the prices
  // out again (only a real change marks the draft changed).
  const eventKey = `${guests}|${JSON.stringify(context.values)}`;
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
  };
  const total = drinksTotalCents(document.drinks);

  return (
    <div className="priced-section drinks-section">
      <div className="priced-section-head">
        <strong aria-label="Drinks total">{formatCents(total)}</strong>
        <PriceLock locked={locked} onToggle={() => setLocked(!locked)} section="Drinks" />
      </div>
      <p className="muted"><T id="structured-editor.drinks.hint">One list for you. The client version splits it into Non-alcoholic drinks and Alcohol package by each package's type.</T></p>
      {document.drinks.length === 0 && <p className="muted"><T id="structured-editor.drinks.none">No drink packages yet.</T></p>}
      <ol className="drink-cards">
        {document.drinks.map((pack) => (
          <li key={pack.id} className="drink-card" aria-label={pack.name}>
            <div className="drink-card-head">
              <strong>{pack.name}</strong>
              <span className={`pill drink-type-tag ${pack.alcoholic ? "drink-type-alcoholic" : "drink-type-non-alcoholic"}`}>
                {pack.alcoholic ? <T id="structured-editor.drinks.type.alcoholic">Alcoholic</T> : <T id="structured-editor.drinks.type.non-alcoholic">Non-alcoholic</T>}
              </span>
              {pack.custom && <small className="muted"><T id="structured-editor.drinks.custom-label">Custom · this event</T></small>}
              <span className="drink-card-price" aria-label={`${pack.name} price`}>{formatCents(pack.priceCents)}</span>
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${pack.name}`} disabled={!editable || syncing} onClick={() => removePackage(pack)}>
                <X size={14} aria-hidden />
              </Button>
            </div>
            {pack.pricing && (
              <DrinkFormula pack={pack} pricing={pack.pricing} guests={guests} locked={locked} disabled={!editable}
                onPricing={(pricing) => setPricing(pack, pricing)} />
            )}
            {pack.lines.length > 0 && (
              <ul className="drink-lines" aria-label={`${pack.name} drinks`}>
                {pack.lines.map((line, index) => (
                  <li key={pack.lineRefs[index] ?? `${index}:${line}`}>
                    <span>{line}</span>
                    {pack.lineRefs[index] && (
                      <Button variant="ghost" size="icon" aria-label={`Remove ${line} from ${pack.name}`} disabled={!editable || syncing}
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
        <SearchAdd label="Add drink package" placeholder={placeholder} options={options} disabled={!editable} browse
          onPick={pick}
          createLabel={() => <><Plus size={16} aria-hidden="true" /><T id="structured-editor.drinks.create-custom">Create a custom package</T></>}
          onCreate={(typed) => setCreating(typed)} />
      ) : (
        <div className="drinks-custom">
          <h4><T id="structured-editor.drinks.custom-title">Custom package · this event</T></h4>
          <CustomDrinkPackageForm startOpen initialName={creating} onClose={() => setCreating(null)} onAdd={addCustom}
            barItems={catalog.data?.barItems ?? []} menuItems={catalog.data?.drinkMenuItems ?? []} />
        </div>
      )}
    </div>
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
    <Price label={`${pack.name} unit price`} cents={pricing.priceCents} locked={locked} disabled={disabled} allowEmpty
      onChange={(priceCents) => onPricing({ ...pricing, priceCents })} />
  );
  let words: ReactNode;
  switch (pricing.mode) {
    case "per_guest":
      words = <>{price}<T id="structured-editor.drinks.formula.per-guest" values={{ guests }}>{" per guest × {guests} guests"}</T></>;
      break;
    case "per_serving_hourly":
      words = (
        <>
          {price}<T id="structured-editor.drinks.formula.per-serving">{" per serving × "}</T>
          <NumberInput label={`${pack.name} servings per guest per hour`} value={pricing.servingsPerGuestPerHour} disabled={disabled}
            onChange={(servings) => { if (servings > 0) onPricing({ ...pricing, servingsPerGuestPerHour: servings }); }} />
          <T id="structured-editor.drinks.formula.hourly" values={{ guests, hours: hours(pack.barHours) }}>{" servings/hr × {guests} guests × {hours} hrs"}</T>
        </>
      );
      break;
    case "per_serving":
      words = (
        <>
          {price}<T id="structured-editor.drinks.formula.per-serving">{" per serving × "}</T>
          <NumberInput label={`${pack.name} servings per guest`} value={pricing.servingsPerGuest} disabled={disabled}
            onChange={(servings) => { if (servings > 0) onPricing({ ...pricing, servingsPerGuest: servings }); }} />
          <T id="structured-editor.drinks.formula.servings" values={{ guests }}>{" servings per guest × {guests} guests"}</T>
        </>
      );
      break;
    case "single":
      words = <>{price}<T id="structured-editor.drinks.formula.single">{" for the package"}</T></>;
      break;
  }
  return <p className="priced-formula drink-formula">{words}</p>;
}
