import { useState } from "react";
import { Plus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { drinkPricingLabels, drinkTypeLabels, isDrinkRecipe, type EventDrinks, type EventDrinksValue } from "../../../shared/drinks";
import { formatCents } from "../../../shared/proposal-pricing";
import { CustomDrinkPackageForm } from "./event-drinks-custom";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { allPages, inventoryApi, recipesApi } from "../../services/core";
import { planningApi } from "../../services/planning";
import { Plural, T, useCopy } from "../../app/copy";
import { CardActions } from "./event-tabs";
import "./event-drinks.css";

// The Menu card's Drinks tab. The event adds drink
// packages (Kitchen › Packages); each is a foldable section with
// the package's items for the guest count, and a primary's shortfall taken from
// its backups in order. Quantities, removed items and items added just for this
// event change this event only, never the package. Its items are the event's
// bar requirements. Users with events.write edit; everyone else reads.
type Saved = EventDrinksValue;

const number = (value: number | null) => (value === null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 2 }));

// What the tab shows, and the choices of whoever may change it.
export function useEventDrinks(eventId: string) {
  const drinks = useResource(["event-drinks", eventId], () => planningApi.drinks(eventId));
  const canEdit = drinks.data?.canEdit ?? false;
  const packages = useResource(["drink-packages"], () => planningApi.drinkPackages(), { enabled: canEdit });
  const barItems = useResource(
    ["inventory-items", "bar"],
    () => allPages((cursor) => inventoryApi.list({ list: "bar" }, cursor)),
    { reference: true, enabled: canEdit },
  );
  // Drink menu items for custom packages.
  const menu = useResource(["recipes", "drinks"], () => recipesApi.list(), { reference: true, enabled: canEdit });
  return { drinks, canEdit, packages, barItems, menu };
}

export function EventDrinksTab({ event }: { event: FlowEvent }) {
  const { drinks, canEdit, packages, barItems, menu } = useEventDrinks(event.id);
  const qtyPlaceholder = useCopy("event-drinks.qty.placeholder", "Qty");
  const [error, setError] = useState("");
  const [extra, setExtra] = useState({ itemId: "", quantity: "" });
  if (drinks.error) return <ErrorText message={drinks.error} />;
  if (!drinks.data) return <LoadingSkeleton />;
  const data: EventDrinks = drinks.data;
  const value: Saved = data.value;
  const save = async (next: Saved) => {
    setError("");
    try {
      drinks.replace(await planningApi.setDrinks(event.id, next));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const withPackage = (packageId: string, change: (saved: Saved["packages"][number]) => Saved["packages"][number]) =>
    save({ ...value, packages: value.packages.map((each) => (each.packageId === packageId ? change(each) : each)) });
  // This event's price, servings and bar hours for a catalog package.
  const override = (packageId: string, key: "priceCents" | "servingsPerGuestPerHour" | "barHours", raw: string, current: number | null) => {
    const text = raw.trim();
    const next = text === "" ? undefined : key === "priceCents" ? Math.round(Number(text) * 100) : Number(text);
    if (next !== undefined && (!Number.isFinite(next) || next < 0)) return;
    if (next === current) return;
    void withPackage(packageId, (entry) => {
      const copy = { ...entry };
      if (next === undefined) delete copy[key];
      else copy[key] = next;
      return copy;
    });
  };
  const offered = (packages.data ?? []).filter(
    (each) => !each.archived && !value.packages.some((saved) => saved.packageId === each.id),
  );
  const extraOptions = (barItems.data ?? []).filter(
    (item) => !value.extras.some((saved) => saved.itemId === item.id),
  );
  return (
    <>
      {canEdit && offered.length > 0 && (
        <CardActions>
          <Dropdown
            aria-label="Add Package"
            value=""
            placeholder={<><Plus size={14} /> <T id="event-drinks.add-package">Add package</T></>}
            options={offered.map((each) => ({ value: each.id, label: each.name }))}
            onValueChange={(packageId) => {
              if (packageId) void save({ ...value, packages: [...value.packages, { packageId, quantities: {}, removed: [] }] });
            }}
          />
        </CardActions>
      )}
      <ErrorText message={error} />
      {!data.packages.length && !data.extras.length && (
        <p className="muted"><T id="event-drinks.no-drinks-yet">No drink packages on this event yet.</T></p>
      )}
      {data.packages.map((each) => (
          <details key={each.packageId} className="drinks-package" open data-package={each.name}>
            <summary>
              <strong>{each.name}</strong>
              {/* the type tag and the package's price on this event. */}
              <span className="badge" data-drink-type={each.type}>{drinkTypeLabels[each.type]}</span>
              {each.custom && <span className="badge"><T id="event-drinks.custom-tag">Custom</T></span>}
              <span className="muted"> · <Plural id="event-drinks.guests" count={data.guests} one="{count} guest" other="{count} guests" /></span>
              <span className="drinks-price" aria-label={`Price of ${each.name}`}>
                {each.priceCents === null ? <T id="event-drinks.unpriced">No price</T> : formatCents(each.priceCents)}
              </span>
              {each.archived && <span className="badge"><T id="event-drinks.archived">Archived</T></span>}
              {canEdit && (
                <Button
                  variant="destructive-ghost"
                  aria-label={`Remove ${each.name}`}
                  onClick={(e) => {
                    e.preventDefault();
                    void save(each.custom
                      ? { ...value, custom: value.custom.filter((entry) => entry.id !== each.packageId) }
                      : { ...value, packages: value.packages.filter((entry) => entry.packageId !== each.packageId) });
                  }}
                >
                  <Trash2 size={14} /> <T id="event-drinks.remove">Remove</T>
                </Button>
              )}
            </summary>
            <p className="drinks-pricing muted">
              {drinkPricingLabels[each.pricing.mode]}
              {canEdit && !each.custom && (
                <>
                  {" · "}
                  <label>
                    <T id="event-drinks.event-price">Price on This Event</T>{" "}
                    <input className="drinks-qty" aria-label={`Event price of ${each.name}`} inputMode="decimal"
                      key={`${each.pricing.priceCents}`}
                      defaultValue={each.pricing.priceCents === null ? "" : (each.pricing.priceCents / 100).toFixed(2)}
                      onBlur={(e) => override(each.packageId, "priceCents", e.target.value, each.pricing.priceCents)} />
                  </label>
                  {each.pricing.mode === "per_serving_hourly" && (
                    <>
                      {" "}
                      <label>
                        <T id="event-drinks.servings-hour">Servings Per Guest Per Hour</T>{" "}
                        <input className="drinks-qty" aria-label={`Servings per guest per hour of ${each.name}`} inputMode="decimal"
                          key={`s${each.pricing.servingsPerGuestPerHour}`} defaultValue={each.pricing.servingsPerGuestPerHour}
                          onBlur={(e) => override(each.packageId, "servingsPerGuestPerHour", e.target.value, each.pricing.mode === "per_serving_hourly" ? each.pricing.servingsPerGuestPerHour : null)} />
                      </label>{" "}
                      <label>
                        <T id="event-drinks.bar-hours">Bar Hours</T>{" "}
                        <input className="drinks-qty" aria-label={`Bar hours of ${each.name}`} inputMode="decimal"
                          key={`h${each.barHours}`} defaultValue={each.barHours}
                          onBlur={(e) => override(each.packageId, "barHours", e.target.value, each.barHours)} />
                      </label>
                    </>
                  )}
                </>
              )}
            </p>
            {(each.menuItems.length > 0 || each.customDrinks.length > 0) && (
              <ul className="drinks-names" aria-label={`Other drinks in ${each.name}`}>
                {each.menuItems.map((item) => <li key={item.recipeId}>{item.name} <small className="muted"><T id="event-drinks.menu-item">(menu item)</T></small></li>)}
                {each.customDrinks.map((name, i) => <li key={`${name}${i}`}>{name} <small className="muted"><T id="event-drinks.custom-drink">(custom drink)</T></small></li>)}
              </ul>
            )}
            {each.rows.length > 0 && (
            <table className="drinks-table">
              <thead>
                <tr>
                  <th><T id="event-drinks.item">Item</T></th>
                  <th><T id="event-drinks.qty">Qty</T></th>
                  <th><T id="event-drinks.stock">Stock</T></th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {each.rows.map((row) => (
                  <tr key={`${row.lineItemId}:${row.itemId}`} data-backup={row.backupNumber ?? undefined}>
                    <td>
                      {row.backupNumber === null ? row.itemName : (
                        <><T id="event-drinks.backup-for" values={{ number: row.backupNumber, primary: row.primaryName ?? "" }}>{"Backup {number} for {primary}"}</T>: {row.itemName}</>
                      )}
                      {row.shortfall > 0 && (
                        <span className="drinks-warning" role="status">
                          <TriangleAlert size={14} aria-hidden />
                          <T id="event-drinks.short" values={{ shortfall: number(row.shortfall), unit: row.unit }}>{" {shortfall} {unit} short, even with backups."}</T>
                        </span>
                      )}
                    </td>
                    <td>
                      {canEdit && row.backupNumber === null ? (
                        <input
                          key={`${row.needed}`}
                          className="drinks-qty"
                          aria-label={`Quantity of ${row.itemName}`}
                          inputMode="numeric"
                          placeholder={qtyPlaceholder} data-copy-id="event-drinks.qty.placeholder"
                          defaultValue={row.needed}
                          onBlur={(e) => {
                            const next = Number(e.target.value.trim());
                            if (e.target.value.trim() === "" || !Number.isFinite(next) || next < 0 || next === row.needed) return;
                            void withPackage(each.packageId, (entry) => ({ ...entry, quantities: { ...entry.quantities, [row.itemId]: next } }));
                          }}
                        />
                      ) : (
                        <span>{number(row.backupNumber === null ? row.needed : row.quantity)}</span>
                      )}
                      {row.handChanged && <small className="muted"> <T id="event-drinks.changed">(changed)</T></small>}
                    </td>
                    <td>{number(row.stock)}</td>
                    {canEdit && (
                      <td>
                        {row.backupNumber === null && (
                          <Button
                            variant="destructive-ghost"
                            aria-label={`Remove ${row.itemName} from this event`}
                            onClick={() => void withPackage(each.packageId, (entry) => {
                              const quantities = { ...entry.quantities };
                              delete quantities[row.itemId];
                              return { ...entry, quantities, removed: [...entry.removed, row.itemId] };
                            })}
                          >
                            <Trash2 size={14} />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            )}
            {each.removed.length > 0 && (
              <p className="muted drinks-removed">
                <T id="event-drinks.removed-here">{"Removed on this event: "}</T>
                {each.removed.map((removed) => (
                  <span key={removed.itemId} className="drinks-removed-item">
                    {removed.itemName}
                    {canEdit && (
                      <Button
                        variant="ghost"
                        aria-label={`Put back ${removed.itemName}`}
                        onClick={() => void withPackage(each.packageId, (entry) => ({ ...entry, removed: entry.removed.filter((id) => id !== removed.itemId) }))}
                      >
                        <RotateCcw size={14} />
                      </Button>
                    )}
                  </span>
                ))}
              </p>
            )}
          </details>
      ))}
      {canEdit && (
        <CustomDrinkPackageForm
          barItems={(barItems.data ?? []).filter((item) => !item.archivedAt).map((item) => ({ id: item.id, name: item.name }))}
          menuItems={(menu.data ?? []).filter(isDrinkRecipe).map((recipe) => ({ id: recipe.id, name: recipe.name }))}
          onAdd={async (pack) => {
            drinks.replace(await planningApi.setDrinks(event.id, { ...value, custom: [...value.custom, pack] }));
          }}
        />
      )}
      {(data.extras.length > 0 || canEdit) && (
        <div className="drinks-extras">
          <h3><T id="event-drinks.just-for-this-event">Just for This Event</T></h3>
          {data.extras.length > 0 && (
            <table className="drinks-table">
              <tbody>
                {data.extras.map((row) => (
                  <tr key={row.itemId}>
                    <td>{row.itemName}</td>
                    <td>
                      {canEdit ? (
                        <input
                          className="drinks-qty"
                          aria-label={`Quantity of ${row.itemName}`}
                          inputMode="numeric"
                          defaultValue={row.quantity}
                          onBlur={(e) => {
                            const next = Number(e.target.value.trim());
                            if (e.target.value.trim() === "" || !Number.isFinite(next) || next < 0 || next === row.quantity) return;
                            void save({ ...value, extras: value.extras.map((entry) => (entry.itemId === row.itemId ? { ...entry, quantity: next } : entry)) });
                          }}
                        />
                      ) : number(row.quantity)}
                    </td>
                    <td>{number(row.stock)}</td>
                    {canEdit && (
                      <td>
                        <Button
                          variant="destructive-ghost"
                          aria-label={`Remove ${row.itemName}`}
                          onClick={() => void save({ ...value, extras: value.extras.filter((entry) => entry.itemId !== row.itemId) })}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {canEdit && (
            <form
              className="drinks-add-extra"
              onSubmit={(e) => {
                e.preventDefault();
                const quantity = Number(extra.quantity);
                if (!extra.itemId || !Number.isFinite(quantity) || quantity < 0 || extra.quantity.trim() === "") return;
                setExtra({ itemId: "", quantity: "" });
                void save({ ...value, extras: [...value.extras, { itemId: extra.itemId, quantity }] });
              }}
            >
              <Dropdown
                searchable
                aria-label="Item Just for This Event"
                value={extra.itemId}
                placeholder={<T id="event-drinks.choose-item">Choose a Bar Inventory item</T>}
                options={extraOptions.map((item) => ({ value: item.id, label: item.name }))}
                onValueChange={(itemId) => setExtra({ ...extra, itemId })}
              />
              <input
                className="drinks-qty"
                aria-label="Quantity Just for This Event"
                inputMode="numeric"
                placeholder={qtyPlaceholder} data-copy-id="event-drinks.qty.placeholder"
                value={extra.quantity}
                onChange={(e) => setExtra({ ...extra, quantity: e.target.value })}
              />
              <Button type="submit" variant="outline">
                <Plus size={14} /> <T id="event-drinks.add-item">Add an Item Just for This Event</T>
              </Button>
            </form>
          )}
        </div>
      )}
    </>
  );
}
