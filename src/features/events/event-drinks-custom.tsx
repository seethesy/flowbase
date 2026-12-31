import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  customDrinkPackageSchema,
  customPricingModes,
  drinkPricingLabels,
  drinkTypeLabels,
  drinkTypes,
  type CustomDrinkLine,
  type CustomDrinkPackage,
  type DrinkPricingMode,
  type DrinkType,
} from "../../../shared/drinks";
import { Button, ErrorText, FormField } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { T, useCopy } from "../../app/copy";

// A drink package made for this event only: a name, a type, a pricing
// mode (per serving: price × servings per guest × guests, or one package cost)
// and lines. A line is a Bar Inventory item (counted in the bar quantities at
// 1 per guest until changed), a drink menu item, or a custom drink name typed
// into the picker ("Add as a custom drink"), which is only a name.
type Option = { id: string; name: string };
type Draft = { name: string; type: DrinkType; mode: DrinkPricingMode; price: string; servings: string; lines: CustomDrinkLine[] };
const blank: Draft = { name: "", type: "alcoholic", mode: "single", price: "", servings: "1", lines: [] };

// The proposal editor opens it from its Add drink package search
// (`startOpen`, with what was typed as the name) and hears when it closes.
export function CustomDrinkPackageForm({ barItems, menuItems, onAdd, startOpen = false, initialName = "", onClose }: {
  barItems: Option[];
  menuItems: Option[];
  onAdd: (pack: CustomDrinkPackage) => Promise<void>;
  startOpen?: boolean;
  initialName?: string;
  onClose?: () => void;
}) {
  const [draft, setDraftState] = useState<Draft | null>(startOpen ? { ...blank, name: initialName } : null);
  const setDraft: typeof setDraftState = (next) => {
    setDraftState(next);
    if (next === null) onClose?.();
  };
  const [error, setError] = useState("");
  const namePlaceholder = useCopy("event-drinks.custom.name.placeholder", "e.g. Holiday Signature Cocktails");
  if (!draft)
    return (
      <Button variant="outline" onClick={() => setDraft(blank)}>
        <Plus size={14} /> <T id="event-drinks.custom.add">Add a Custom Package</T>
      </Button>
    );
  const label = (line: CustomDrinkLine) =>
    line.kind === "custom" ? line.name
      : line.kind === "bar" ? barItems.find((item) => item.id === line.itemId)?.name ?? "Bar Item"
        : menuItems.find((item) => item.id === line.recipeId)?.name ?? "Menu Item";
  const has = (value: string) => draft.lines.some((line) =>
    (line.kind === "bar" && `bar:${line.itemId}` === value) || (line.kind === "menu" && `menu:${line.recipeId}` === value));
  const add = (line: CustomDrinkLine) => setDraft((d) => (d ? { ...d, lines: [...d.lines, line] } : d));
  const submit = async () => {
    setError("");
    const parsed = customDrinkPackageSchema.safeParse({
      id: crypto.randomUUID(),
      name: draft.name,
      type: draft.type,
      pricing: {
        mode: draft.mode,
        priceCents: draft.price.trim() === "" ? null : Math.round(Number(draft.price) * 100),
        ...(draft.mode === "per_serving" && { servingsPerGuest: Number(draft.servings) }),
      },
      lines: draft.lines,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the package.");
    try {
      await onAdd(parsed.data);
      setDraft(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <form className="drinks-custom-form" aria-label="Custom Package" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <ErrorText message={error} />
      <FormField label={<T id="event-drinks.custom.name">Name</T>}>
        <input aria-label="Custom Package Name" maxLength={120} placeholder={namePlaceholder} data-copy-id="event-drinks.custom.name.placeholder"
          value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </FormField>
      <FormField label={<T id="event-drinks.custom.type">Type</T>}>
        <Dropdown aria-label="Custom Package Type" value={draft.type}
          onValueChange={(type) => setDraft({ ...draft, type: type as DrinkType, mode: customPricingModes[type as DrinkType].includes(draft.mode) ? draft.mode : "single" })}>
          {drinkTypes.map((type) => <option key={type} value={type}>{drinkTypeLabels[type]}</option>)}
        </Dropdown>
      </FormField>
      <FormField label={<T id="event-drinks.custom.pricing">Pricing</T>}>
        <Dropdown aria-label="Custom Package Pricing" value={draft.mode} onValueChange={(mode) => setDraft({ ...draft, mode: mode as DrinkPricingMode })}>
          {customPricingModes[draft.type].map((mode) => <option key={mode} value={mode}>{drinkPricingLabels[mode]}</option>)}
        </Dropdown>
      </FormField>
      <FormField label={draft.mode === "single" ? <T id="event-drinks.custom.price-single">Package Price</T> : <T id="event-drinks.custom.price-serving">Price Per Serving</T>}>
        <input aria-label="Custom Package Price" inputMode="decimal" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
      </FormField>
      {draft.mode === "per_serving" && (
        <FormField label={<T id="event-drinks.custom.servings">Servings Per Guest</T>}>
          <input aria-label="Servings Per Guest" inputMode="decimal" value={draft.servings} onChange={(e) => setDraft({ ...draft, servings: e.target.value })} />
        </FormField>
      )}
      <ul className="drinks-custom-lines" aria-label="Custom Package Lines">
        {draft.lines.map((line, index) => (
          <li key={`${index}:${label(line)}`}>
            <span>{label(line)}</span>
            {line.kind === "custom" && <small className="muted"> <T id="event-drinks.custom.custom-drink">(custom drink)</T></small>}
            <Button variant="destructive-ghost" aria-label={`Remove ${label(line)}`}
              onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== index) })}><Trash2 size={14} /></Button>
          </li>
        ))}
      </ul>
      <Dropdown
        searchable
        aria-label="Add a Drink to the Custom Package"
        value=""
        placeholder={<><Plus size={16} aria-hidden="true" /><T id="event-drinks.custom.add-line">Add a Drink</T></>}
        options={[
          ...barItems.filter((item) => !has(`bar:${item.id}`)).map((item) => ({ value: `bar:${item.id}`, label: item.name })),
          ...menuItems.filter((item) => !has(`menu:${item.id}`)).map((item) => ({ value: `menu:${item.id}`, label: `${item.name} (menu)` })),
        ]}
        onValueChange={(value) => {
          if (value.startsWith("bar:")) add({ kind: "bar", itemId: value.slice(4), amount: { type: "per_guest", value: 1 } });
          else if (value.startsWith("menu:")) add({ kind: "menu", recipeId: value.slice(5) });
        }}
        creatable={{
          label: <T id="event-drinks.custom.add-custom-drink">Add As a Custom Drink</T>,
          onCreate: (name) => { add({ kind: "custom", name: name.trim() }); return ""; },
        }}
      />
      <div className="form-actions">
        <Button type="submit"><T id="event-drinks.custom.save">Add Package</T></Button>
        <Button variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => setDraft(null)}><T id="event-drinks.custom.cancel">Cancel</T></Button>
      </div>
    </form>
  );
}
