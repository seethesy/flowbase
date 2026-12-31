import { Dropdown } from "../../components/ui/Dropdown";
import { usePermissions } from "../../app/permissions";
import { Fragment, useId, useState } from "react";
import { Plus } from "lucide-react";
import { type InventoryItem } from "../../../shared/inventory";
import { MAX_PIECES_PER_GUEST, piecesPerGuestOf, piecesPerGuestProblem } from "../../../shared/pieces";
import { dietaryTagHints, type Recipe, type RecipeInput } from "../../../shared/recipes";
import { listOptions } from "../../../shared/settings";
import { unitLabel, unitSchema, type Unit } from "../../../shared/units";
import { canSeeField } from "../../../shared/visibility";
import { allPages, inventoryApi, recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { AddField, Button, created, FormField, FormDrawer, HintTip, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useInAddForm, useRequiredFields } from "../../components/shared";
import { firstProblem, type EditCheck, type EditProblem, type PageEdit } from "../../components/shared/page-edit";
import { useBusinessSettings } from "../../services/settings";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";
import { copySlug } from "../../../shared/copy";
import { ItemPicker } from "../inventory/item-picker";
import "../inventory/inventory.css";

// The recipe's parts as inputs: the dish, ingredients, method, and
// allergens and dietary tags. The New recipe drawer shows them all; a recipe's
// page shows each in its card in the page's Edit.

type LineDraft = {
  key: string;
  id?: string;
  itemId: string;
  quantity: string;
  unit: Unit | "";
  prepNote: string;
  cost: string;
};

let nextKey = 0;

const newKey = () => `line-${nextKey++}`;

const dollars = (cents: number | null) =>
  cents === null ? "" : (cents / 100).toFixed(2);

const toCents = (value: string) =>
  value.trim() === "" ? null : Math.round(Number(value) * 100);

// Checkboxes for a settings list: the active values, plus any the dish already has
// that were archived since (marked, so saving never drops them).
export function TagChoices({
  label,
  options,
  hints,
  value,
  onChange,
}: {
  label: string;
  options: { label: string; archived: boolean }[];
  hints?: Readonly<Record<string, string>>;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const hinted = options.filter((option) => hints?.[option.label]);
  // In an add form the hints sit behind an ⓘ beside the legend.
  const tipped = useInAddForm() && hints && hinted.length > 0;
  return (
    <fieldset className="form-group" aria-label={label}>
      <legend>
        <T id={`recipes.tag-choices.${copySlug(label)}`}>{label}</T>
        {tipped && <HintTip field={label}>{hinted.map((option, index) => (
          <Fragment key={option.label}>{index > 0 && <br />}{option.label}: {hints[option.label]}</Fragment>
        ))}</HintTip>}
      </legend>
      <div className="recipe-tag-choices">
        {options.map((option) => (
          <label className="checkbox-filter" key={option.label}>
            <RoundCheck
              checked={value.includes(option.label)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...value, option.label]
                    : value.filter((other) => other !== option.label),
                )
              }
            />
            {option.archived ? <T id="recipes.tag-choices.archived" values={{ label: option.label }}>{"{label} (Archived)"}</T> : option.label}
          </label>
        ))}
      </div>
      {!tipped && hints && hinted.length > 0 && (
        <ul className="muted">
          {hinted.map((option) => (
            <li key={option.label}>
              <small>
                {option.label}: {hints[option.label]}
              </small>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

// A recipe as its form and its page's Edit hold it: every
// part as typed, saved through one update.
export type RecipeDraft = {
  name: string;
  category: string;
  subcategory: string;
  otherCategories: string[];
  description: string;
  // The dish's (or drink's) starting note on new BEO lines.
  beoNote: string;
  servings: string;
  portionSize: string;
  piecesPerGuest: string;
  lines: LineDraft[];
  steps: string;
  finishingNote: string;
  allergens: string[];
  allergenNote: string;
  dietaryTags: string[];
  active: boolean;
};

// A saved recipe's draft. Lines are keyed by their id, so a draft nobody
// touched matches its recipe.
export const recipeDraftOf = (recipe: Recipe): RecipeDraft => ({
  name: recipe.name,
  category: recipe.category,
  subcategory: recipe.subcategory,
  otherCategories: recipe.otherCategories.map((entry) => entry.category),
  description: recipe.description,
  beoNote: recipe.beoNote,
  servings: recipe.yield ? String(recipe.yield.servings) : "",
  portionSize: recipe.yield?.portionSize ?? "",
  piecesPerGuest: String(recipe.piecesPerGuest ?? ""),
  lines: recipe.lines.map((line) => ({
    key: line.id,
    id: line.id,
    itemId: line.itemId,
    quantity: line.quantity === null ? "" : String(line.quantity),
    unit: line.unit ?? "",
    prepNote: line.prepNote,
    cost: dollars(line.enteredCostCents),
  })),
  steps: recipe.steps.join("\n"),
  finishingNote: recipe.finishingNote,
  allergens: recipe.allergens,
  allergenNote: recipe.allergenNote,
  dietaryTags: recipe.dietaryTags,
  active: recipe.active,
});

const newRecipeDraft = (category: string): RecipeDraft => ({
  name: "", category, subcategory: "", otherCategories: [], description: "", beoNote: "", servings: "", portionSize: "", piecesPerGuest: "",
  lines: [], steps: "", finishingNote: "", allergens: [], allergenNote: "", dietaryTags: [], active: true,
});

// Pieces per guest, on a recipe and a menu item.
export const piecesCheck: EditCheck<{ piecesPerGuest: string }> = (draft) => {
  const message = piecesPerGuestProblem(draft.piecesPerGuest);
  return message !== null && { field: "piecesPerGuest", message };
};
export function PiecesField({ value, onChange, field }: { value: string; onChange: (value: string) => void; field: ReturnType<RecipeDraftEdit["field"]> }) {
  return (
    <FormField label={<T id="recipes.recipe-form.pieces-per-guest">Pieces per Guest</T>} hint={<T id="recipes.recipe-form.pieces-per-guest-hint">For food counted in pieces, e.g. 2 for passed shrimp</T>}>
      <input type="number" min="0" max={MAX_PIECES_PER_GUEST} step="0.01" aria-label="Pieces per Guest" value={value}
        onChange={(e) => onChange(e.target.value)} {...field} />
    </FormField>
  );
}

// What Save changes checks, in reading order: the name (the page's title),
// Ingredients line by line, then Dish's yield and pieces per guest.
export const recipeChecks: EditCheck<RecipeDraft>[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => {
    for (const [index, line] of draft.lines.entries()) {
      const where = `Ingredients › Ingredient ${index + 1}`;
      if (!line.itemId) return { field: `lines.${line.key}.itemId`, message: `${where}: pick an ingredient.` };
      if (line.quantity.trim() && !line.unit) return { field: `lines.${line.key}.unit`, message: `${where} unit: pick a unit for the quantity.` };
    }
    return null;
  },
  (draft) => draft.servings.trim() !== "" && !(Number(draft.servings) > 0) &&
    { field: "servings", message: "Dish › Yield (Servings): enter servings above zero." },
  piecesCheck,
];

// The draft as the recipe API takes it. A category picked again keeps its
// stored subcategory; entered line costs are sent only to those who see costs.
export function recipeInputOf(draft: RecipeDraft, recipe: Recipe | undefined, showCost: boolean): RecipeInput {
  return {
    kind: "recipe",
    name: draft.name,
    category: draft.category,
    subcategory: draft.subcategory,
    otherCategories: draft.otherCategories.filter((label) => label !== draft.category).map((label) =>
      recipe?.otherCategories.find((entry) => entry.category === label) ?? { category: label, subcategory: "" }),
    description: draft.description,
    beoNote: draft.beoNote,
    lines: draft.lines.map((line) => ({
      id: line.id,
      itemId: line.itemId,
      quantity: line.quantity.trim() ? Number(line.quantity) : null,
      unit: line.quantity.trim() && line.unit ? line.unit : null,
      prepNote: line.prepNote,
      ...(showCost && { enteredCostCents: toCents(line.cost) }),
    })),
    steps: draft.steps
      .split("\n")
      .map((step) => step.replace(/^\s*\d+[.)]\s*/, "").trim())
      .filter(Boolean),
    finishingNote: draft.finishingNote,
    yield: draft.servings.trim() ? { servings: Number(draft.servings), portionSize: draft.portionSize } : null,
    piecesPerGuest: piecesPerGuestOf(draft.piecesPerGuest),
    allergens: draft.allergens,
    allergenNote: draft.allergenNote,
    dietaryTags: draft.dietaryTags,
    active: draft.active,
  };
}

// What a part's inputs read and write: the page's Edit, or the New recipe
// drawer's own state.
export type RecipeDraftEdit = Pick<PageEdit<RecipeDraft>, "set" | "update" | "field"> & { draft: RecipeDraft };

// Dish: category, subcategory, other menu categories, description, yield,
// portion size, pieces per guest and Active. The page's title holds the name, and New recipe its
// Required box.
export function RecipeDishFields({ edit }: { edit: RecipeDraftEdit }) {
  const { draft, set, field } = edit;
  const settings = useBusinessSettings();
  return <>
      <FormField label={<T id="recipes.recipe-form.category">Category</T>}>
        <Dropdown
          aria-label="Category"
          value={draft.category}
          onChange={(e) => set("category", e.target.value)}
        >
          {listOptions(settings.lists.recipe_category, draft.category).map((option) => (
            <option key={option.label} value={option.label}>
              {option.archived ? `${option.label} (Archived)` : option.label}
            </option>
          ))}
        </Dropdown>
      </FormField>
      <FormField label={<T id="recipes.recipe-form.subcategory">Subcategory</T>} hint={<T id="recipes.recipe-form.subcategory-hint">The menu's heading under the category, e.g. Pasta</T>}>
        <input
          aria-label="Subcategory"
          maxLength={100}
          value={draft.subcategory}
          onChange={(e) => set("subcategory", e.target.value)}
        />
      </FormField>
      <FormField label={<T id="recipes.recipe-form.also-listed-under">Also Listed Under</T>} hint={<T id="recipes.recipe-form.also-listed-under-hint">Other menu categories this dish appears in</T>}>
        <Dropdown
          multiple
          checkboxes
          searchable
          aria-label="Also Listed Under"
          value={draft.otherCategories}
          options={listOptions(settings.lists.recipe_category, draft.otherCategories)
            .filter((option) => option.label !== draft.category)
            .map((option) => ({ value: option.label, label: option.archived ? `${option.label} (archived)` : option.label }))}
          onValueChange={(value) => set("otherCategories", value)}
        />
      </FormField>
      <FormField label={<T id="recipes.recipe-form.description">Description</T>}>
        <textarea
          rows={2}
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </FormField>
      <div className="form-grid">
        <FormField
          label={<T id="recipes.recipe-form.yield-servings">Yield (Servings)</T>}
          hint={<T id="recipes.recipe-form.leave-empty-if-unknown-the">{"Leave empty if unknown; the dish can't be scaled without it"}</T>}
        >
          <input
            type="number"
            min="0"
            step="any"
            value={draft.servings}
            onChange={(e) => set("servings", e.target.value)}
            {...field("servings")}
          />
        </FormField>
        <FormField label={<T id="recipes.recipe-form.portion-size">Portion Size</T>} hint={<T id="recipes.recipe-form.e-g-6-oz">e.g. 6 oz</T>}>
          <input
            value={draft.portionSize}
            onChange={(e) => set("portionSize", e.target.value)}
          />
        </FormField>
        <PiecesField value={draft.piecesPerGuest} onChange={(value) => set("piecesPerGuest", value)} field={field("piecesPerGuest")} />
      </div>
      <label className="checkbox-filter">
        <RoundCheck
          checked={draft.active}
          onChange={(e) => set("active", e.target.checked)}
        />
        <T id="recipes.recipe-form.active">Active</T>
      </label>
  </>;
}

// Ingredients: one group per line (ingredient, quantity, unit, prep note and,
// for those who see costs, the entered cost), with Add ingredient and Remove
// ingredient.
export function RecipeIngredientFields({ edit, recipe, showCost }: { edit: RecipeDraftEdit; recipe?: Recipe; showCost: boolean }) {
  const { draft, update, field } = edit;
  // Every ingredient, whatever the page size: the picker must be
  // complete.
  const ingredients = useResource(
    ["inventory-items", "consumables", "all"],
    () =>
      allPages((cursor) =>
        inventoryApi.list({ kind: "consumable" }, cursor),
      ),
    { reference: true },
  );
  const catalog = ingredients.data ?? [];
  const ids = useId();
  // Archived ingredients already on a line stay pickable for that line.
  const options = [
    ...catalog.map((item) => ({ id: item.id, name: item.name })),
    ...(recipe?.lines ?? [])
      .filter((line) => !catalog.some((item) => item.id === line.itemId))
      .map((line) => ({
        id: line.itemId,
        name: `${line.ingredientName} (archived)`,
      })),
  ].filter(
    (option, index, all) => all.findIndex((o) => o.id === option.id) === index,
  );
  const setLines = (change: (lines: LineDraft[]) => LineDraft[]) => update("lines", change);
  const change = (key: string, next: Partial<LineDraft>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...next } : line)),
    );
  const pickIngredient = (line: LineDraft, item: InventoryItem | undefined) =>
    change(line.key, {
      itemId: item?.id ?? "",
      unit: line.unit || (item?.consumable?.recipeUnit ?? item?.unit ?? ""),
    });
  // A Dropdown takes no data attributes: its box carries the field's mark.
  const marked = (key: string) => {
    const props = field(key);
    return { box: { "data-edit-field": props["data-edit-field"] }, invalid: props["aria-invalid"] ? true : undefined };
  };
  return <>
      {draft.lines.map((line, index) => {
        const item = marked(`lines.${line.key}.itemId`);
        const unit = marked(`lines.${line.key}.unit`);
        return <fieldset
          className="form-group"
          key={line.key}
          aria-label={`Ingredient Line ${index + 1}`}
        >
          <div className="form-grid">
            <FormField label={<T id="recipes.recipe-form.ingredient" values={{ value: index + 1 }}>{"Ingredient {value}"}</T>}>
              <span {...item.box}><ItemPicker
                list="kitchen"
                value={line.itemId}
                invalid={item.invalid}
                placeholder={<T id="recipes.recipe-form.choose-an-ingredient">Choose an ingredient</T>}
                options={options.map((option) => ({ value: option.id, label: option.name, text: option.name }))}
                onPick={(id) => pickIngredient(line, catalog.find((entry) => entry.id === id))}
                onAdded={(added) => {
                  ingredients.update((items) => [...items.filter((entry) => entry.id !== added.id), added]);
                  pickIngredient(line, added);
                }}
                quantity={() => document.getElementById(`${ids}-${line.key}`)}
              /></span>
            </FormField>
            <FormField label={<T id="recipes.recipe-form.quantity">Quantity</T>} hint={<T id="recipes.recipe-form.empty-for-as-needed">Empty for “as needed”</T>}>
              <input
                id={`${ids}-${line.key}`}
                type="number"
                min="0"
                step="any"
                value={line.quantity}
                onChange={(e) =>
                  change(line.key, { quantity: e.target.value })
                }
              />
            </FormField>
            <FormField label={<T id="recipes.recipe-form.unit">Unit</T>}>
              <span {...unit.box}><Dropdown
                value={line.unit}
                aria-invalid={unit.invalid}
                onChange={(e) =>
                  change(line.key, { unit: e.target.value as Unit | "" })
                }
              >
                <option value="">—</option>
                {unitSchema.options.map((option) => (
                  <option key={option} value={option}>
                    {unitLabel(option)}
                  </option>
                ))}
              </Dropdown></span>
            </FormField>
            <FormField label={<T id="recipes.recipe-form.prep-note">Prep Note</T>}>
              <input
                value={line.prepNote}
                onChange={(e) =>
                  change(line.key, { prepNote: e.target.value })
                }
              />
            </FormField>
            {showCost && (
              <FormField
                label={<T id="recipes.recipe-form.entered-cost">Entered Cost ($)</T>}
                hint={<T id="recipes.recipe-form.used-until-the-ingredient-has">Used until the ingredient has a unit cost</T>}
              >
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.cost}
                  onChange={(e) => change(line.key, { cost: e.target.value })}
                />
              </FormField>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setLines((current) =>
                current.filter((other) => other.key !== line.key),
              )
            }
          >
            <T id="recipes.recipe-form.remove-ingredient">Remove Ingredient</T>
          </Button>
        </fieldset>;
      })}
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          setLines((current) => [
            ...current,
            {
              key: newKey(),
              itemId: "",
              quantity: "",
              unit: "",
              prepNote: "",
              cost: "",
            },
          ])
        }
      >
        <Plus size={14} /><T id="recipes.recipe-form.add-ingredient">{" Add Ingredient"}</T>
      </Button>
  </>;
}

// Directions: the steps, one per line.
export function RecipeMethodFields({ edit }: { edit: RecipeDraftEdit }) {
  const { draft, set } = edit;
  return (
      <FormField label={<T id="recipes.recipe-form.steps">Steps</T>} hint={<T id="recipes.recipe-form.one-step-per-line-in">One step per line, in order</T>}>
        <textarea
          rows={5}
          value={draft.steps}
          onChange={(e) => set("steps", e.target.value)}
        />
      </FormField>
  );
}

// The notes a recipe and a menu item both keep: the finishing note (on the
// kitchen card) and the BEO note (the starting note of its lines on new BEOs).
export type RecipeNotes = { finishingNote: string; beoNote: string };
export function NoteFields({ value, onChange }: { value: RecipeNotes; onChange: (change: Partial<RecipeNotes>) => void }) {
  return <>
      <FormField label={<T id="recipes.recipe-form.finishing-note">Finishing Note</T>} hint={<T id="recipes.recipe-form.e-g-garnish-with-microgreens">e.g. garnish with microgreens</T>}>
        <input
          maxLength={1000}
          value={value.finishingNote}
          onChange={(e) => onChange({ finishingNote: e.target.value })}
        />
      </FormField>
      <FormField label={<T id="recipes.recipe-form.beo-note">BEO Note</T>} hint={<T id="recipes.recipe-form.beo-note-hint">{"Starts as this dish's note on every new BEO. For example how to make or plate it."}</T>}>
        <textarea
          aria-label="BEO Note"
          rows={2}
          maxLength={1000}
          value={value.beoNote}
          onChange={(e) => onChange({ beoNote: e.target.value })}
        />
      </FormField>
  </>;
}

export function RecipeNoteFields({ edit }: { edit: RecipeDraftEdit }) {
  const { draft, set } = edit;
  return <NoteFields value={draft} onChange={(change) => {
    if (change.finishingNote !== undefined) set("finishingNote", change.finishingNote);
    if (change.beoNote !== undefined) set("beoNote", change.beoNote);
  }} />;
}

// Allergens and dietary tags, with the allergen note: a recipe's and a menu
// item's.
export type RecipeTags = { allergens: string[]; allergenNote: string; dietaryTags: string[] };
export function TagFields({ value, onChange }: { value: RecipeTags; onChange: (change: Partial<RecipeTags>) => void }) {
  const settings = useBusinessSettings();
  return <>
      <TagChoices
        label="Allergens"
        options={listOptions(settings.lists.allergen, value.allergens)}
        value={value.allergens}
        onChange={(allergens) => onChange({ allergens })}
      />
      <FormField label={<T id="recipes.recipe-form.allergen-note">Allergen Note</T>} hint={<T id="recipes.recipe-form.allergen-note-hint">e.g. Dairy (in the dressing)</T>}>
        <input
          aria-label="Allergen Note"
          maxLength={1000}
          value={value.allergenNote}
          onChange={(e) => onChange({ allergenNote: e.target.value })}
        />
      </FormField>
      <TagChoices
        label="Dietary Tags"
        options={listOptions(settings.lists.dietary_tag, value.dietaryTags)}
        hints={dietaryTagHints}
        value={value.dietaryTags}
        onChange={(dietaryTags) => onChange({ dietaryTags })}
      />
  </>;
}

export function RecipeTagFields({ edit }: { edit: RecipeDraftEdit }) {
  const { draft, set } = edit;
  return <TagFields value={draft} onChange={(change) => {
    if (change.allergens) set("allergens", change.allergens);
    if (change.dietaryTags) set("dietaryTags", change.dietaryTags);
    if (change.allergenNote !== undefined) set("allergenNote", change.allergenNote);
  }} />;
}

// New recipe is an add form: Name in the Required box, then the dish
// (category, subcategory, other menu categories, description, yield, portion
// size, Active), Ingredients, Directions, Notes (finishing note, BEO note) and
// the allergens and dietary tags under Optional, every hint behind an ⓘ;
// Create recipe creates it. A saved recipe is changed on its page, in the
// page's Edit.
export function RecipeForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (recipe: Recipe) => void;
}) {
  const { actor } = usePermissions();
  // Entered line costs are FT+ only; a form that can't see them leaves them alone.
  const showCost = actor !== null && canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  const settings = useBusinessSettings();
  const activeCategories = listOptions(settings.lists.recipe_category).map(
    (option) => option.label,
  );
  const [draft, setDraft] = useState(() =>
    newRecipeDraft(activeCategories.includes("Mains") ? "Mains" : (activeCategories[0] ?? "")));
  const [problem, setProblem] = useState<EditProblem | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const required = useRequiredFields({ name: Boolean(draft.name.trim()) });
  const nameMissing = required.shows("name");
  const update: RecipeDraftEdit["update"] = (key, change) =>
    setDraft((current) => ({ ...current, [key]: change(current[key]) }));
  const edit: RecipeDraftEdit = {
    draft,
    set: (key, value) => update(key, () => value),
    update,
    field: (key, required = false) => ({
      "data-edit-field": key,
      ...(problem?.field === key && { "aria-invalid": true }),
      ...(required && { "aria-required": true }),
    }),
  };
  const save = async () => {
    if (!required.attempt()) return document.getElementById("new-recipe-name")?.focus();
    const found = firstProblem(draft, recipeChecks);
    setProblem(found);
    if (found) return setError(found.message);
    setSaving(true);
    setError("");
    try {
      const saved = await recipesApi.create(recipeInputOf(draft, undefined, showCost));
      // New recipe opens the new recipe's page, so the toast has no Open.
      return created({
        lead: <T id="recipes.new-recipe.recipe-created">Recipe created</T>,
        name: saved.name,
        id: saved.id,
        done: () => {
          void queryClient.invalidateQueries({ queryKey: ["recipes"] });
          onSaved(saved);
          onClose();
        },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      add
      onClose={onClose}
      title={<T id="recipes.recipe-form.new-recipe">New Recipe</T>}
      onSubmit={save}
      error={error}
      saving={saving}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="recipes.recipe-form.create-recipe">Create Recipe</T>}
      cancelLabel={<T id="recipes.recipe-form.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <AddField label={<T id="recipes.recipe-form.name">Name</T>} htmlFor="new-recipe-name" required errorId="new-recipe-name-error"
          error={nameMissing ? <T id="recipes.recipe-form.name-missing">{"Enter the recipe's name."}</T> : undefined}>
          <input
            id="new-recipe-name"
            value={draft.name}
            onChange={(e) => edit.set("name", e.target.value)}
            autoFocus
            aria-required="true"
            aria-invalid={nameMissing || undefined}
            aria-describedby={nameMissing ? "new-recipe-name-error" : undefined}
          />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="recipes.recipe-form.banner">Fill in Name to create the recipe.</T>
      </MissingBanner>}
      <OptionalGroup>
        <RecipeDishFields edit={edit} />
        <h3 className="form-subheading"><T id="recipes.recipe-form.ingredients">Ingredients</T></h3>
        <RecipeIngredientFields edit={edit} showCost={showCost} />
        <h3 className="form-subheading"><T id="recipes.recipe-form.directions">Directions</T></h3>
        <RecipeMethodFields edit={edit} />
        <h3 className="form-subheading"><T id="recipes.recipe-form.notes">Notes</T></h3>
        <RecipeNoteFields edit={edit} />
        <h3 className="form-subheading"><T id="recipes.recipe-form.allergens-and-dietary-tags">Allergens and Dietary Tags</T></h3>
        <RecipeTagFields edit={edit} />
      </OptionalGroup>
    </FormDrawer>
  );
}
