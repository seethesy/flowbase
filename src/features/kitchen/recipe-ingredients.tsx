import { useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { lineCostSourceLabels, recipeNotCosted, scaleQuerySchema, type Recipe, type RecipeLine, type ScaledLine } from "../../../shared/recipes";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { useDebounced } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, RecordBubble, Section } from "../../components/shared";
import { LineTable } from "../../components/shared/line-table";
import { recipesApi } from "../../services/core";
import { centsLabel, quantityLabel } from "../inventory/inventory-labels";
import { lineQuantity } from "./recipe-list";
import { EmptySection } from "./recipe-sections";
import "./recipe-ingredients.css";

// A recipe's Ingredients card: each line's quantity, the ingredient with its
// prep under it and its cost with where that came from, then the batch cost and
// the cost per serving. The Servings control in its heading works the
// quantities out for another number of servings: a calculator, never part of
// the recipe, so it isn't there in the page's Edit and changing it asks
// nothing about unsaved changes.

// The Servings control's state: what is typed, the servings the quantities are
// shown for (the last ones that can be) and, away from the yield, the lines at
// those servings.
function useServings(recipe: Recipe, asked: number | null) {
  const yields = recipe.yield ? Number(recipe.yield.servings) : null;
  // Null while they follow the yield.
  const [typed, setTyped] = useState<string | null>(asked === null ? null : String(asked));
  const [chosen, setChosen] = useState(asked);
  const text = typed ?? String(yields ?? "");
  const servings = chosen ?? yields;
  const checked = scaleQuerySchema.safeParse(text);
  const type = (next: string) => {
    setTyped(next);
    const valid = scaleQuerySchema.safeParse(next);
    if (valid.success) setChosen(valid.data);
  };
  const scaled = yields !== null && servings !== null && servings !== yields;
  // Typing 120 isn't a question about 1 and 12.
  const settled = useDebounced(servings, 200);
  const load = useResource(["recipes", recipe.id, "scale", String(settled)], () => recipesApi.scale(recipe.id, settled!),
    { enabled: scaled && settled !== null && settled !== yields, keepPrevious: true });
  const lines = scaled && load.data?.ok ? load.data.lines : null;
  return {
    yields, text, type, lines,
    // Something else than the yield is typed: Back returns to it.
    away: typed !== null && checked.data !== yields,
    // The quantities on screen aren't those of the number typed yet.
    pending: scaled && (settled !== servings || load.loading || load.refreshing),
    problem: yields === null || checked.success ? load.error : checked.error.issues[0]?.message,
    back: () => { setTyped(null); setChosen(null); },
    // One more or one less, from the last number that can be scaled to.
    step: (by: number) => type(String(Math.max(1, Math.round(((servings ?? 0) + by) * 100) / 100))),
    servings,
  };
}

function ServingsControl({ value }: { value: ReturnType<typeof useServings> }) {
  const label = useCopy("recipes.servings.label", "Servings");
  const fewer = useCopy("recipes.servings.fewer", "Fewer Servings");
  const moreLabel = useCopy("recipes.servings.more", "More Servings");
  if (value.yields === null)
    return <span className="muted servings-none"><T id="recipes.servings.no-yield">Set a yield to scale this recipe</T></span>;
  return (
    <span className="servings">
      {value.away && <Button type="button" variant="ghost" className="servings__back" onClick={value.back}>
        <T id="recipes.servings.back" values={{ servings: value.yields }}>{"Back to {servings}"}</T>
      </Button>}
      <span className="muted" aria-hidden>{label}</span>
      <span className="servings__stepper" data-joined>
        <button type="button" aria-label={fewer} disabled={(value.servings ?? 0) <= 1} onClick={() => value.step(-1)}><Minus size={14} aria-hidden /></button>
        <input type="number" inputMode="decimal" min="1" step="any" aria-label={label} value={value.text} aria-invalid={value.problem ? true : undefined}
          onChange={(event) => value.type(event.target.value)} />
        <button type="button" aria-label={moreLabel} onClick={() => value.step(1)}><Plus size={14} aria-hidden /></button>
      </span>
    </span>
  );
}

const purchaseUnits = (line: ScaledLine) =>
  line.asNeeded ? "—"
    : line.purchaseQuantity !== null && line.purchaseUnit ? quantityLabel(line.purchaseQuantity, line.purchaseUnit)
    : line.problem ?? "—";

function LineCost({ cost }: { cost: NonNullable<RecipeLine["cost"]> }) {
  return <>
    {centsLabel(cost.cents)}
    <small className={cost.source === "none" ? "recipe-line__no-cost" : undefined} title={cost.problem ?? undefined}>
      <LabelT id="labels.line-cost-source" value={cost.source}>{lineCostSourceLabels[cost.source]}</LabelT>
    </small>
  </>;
}

function Lines({ recipe, scaled, pending }: { recipe: Recipe; scaled: ScaledLine[] | null; pending: boolean }) {
  // Nobody sees a cost column who can't see costs.
  const third = Boolean(scaled) || !recipe.costHidden;
  // Where the card is narrow, an ingredient is a line that names the number.
  const purchaseUnitsLabel = useCopy("recipes.ingredients-section.purchase-units", "Purchase Units");
  return (
    <LineTable className="recipe-lines" aria-busy={pending || undefined}>
      <thead className={scaled ? undefined : "sr-only"}>
        <tr>
          <th scope="col"><T id="recipes.ingredients-section.quantity">Quantity</T></th>
          <th scope="col"><T id="recipes.ingredients-section.ingredient">Ingredient</T></th>
          {third && <th scope="col">{scaled
            ? <T id="recipes.ingredients-section.purchase-units">Purchase Units</T>
            : <T id="recipes.ingredients-section.cost">Cost</T>}</th>}
        </tr>
      </thead>
      <tbody>
        {recipe.lines.map((line) => {
          const now = scaled?.find((entry) => entry.lineId === line.id);
          return (
            <tr key={line.id}>
              <td className="recipe-line__quantity">{scaled ? now ? lineQuantity(now.quantity, now.unit) : "—" : lineQuantity(line.quantity, line.unit)}</td>
              <td data-line="name">
                <RecordBubble kind="item" id={line.itemId}>{line.ingredientName}</RecordBubble>
                {line.ingredientArchived && <T id="recipes.ingredients-section.archived">{" (archived)"}</T>}
                {line.prepNote && <small>{line.prepNote}</small>}
              </td>
              {third && <td data-label={scaled ? purchaseUnitsLabel : undefined}>{scaled ? now && purchaseUnits(now) : line.cost && <LineCost cost={line.cost} />}</td>}
            </tr>
          );
        })}
      </tbody>
    </LineTable>
  );
}

// What closes the card at the recipe's own servings.
function Totals({ recipe }: { recipe: Recipe }) {
  if (!recipe.cost) return null;
  // No ingredient has a cost.
  const notCosted = recipeNotCosted(recipe);
  const none = <T id="recipes.ingredients-section.not-costed">Not costed</T>;
  return <>
    <dl className="recipe-totals">
      <div>
        <dt><T id="recipes.ingredients-section.batch-cost">Batch Cost</T></dt>
        <dd>{notCosted ? none : centsLabel(recipe.cost.batchCents)}</dd>
      </div>
      <div>
        <dt><T id="recipes.ingredients-section.per-serving">Per Serving</T></dt>
        <dd>{notCosted ? none
          : recipe.cost.perServingCents === null ? <T id="recipes.ingredients-section.needs-a-yield">Needs a yield</T>
          : centsLabel(recipe.cost.perServingCents)}</dd>
      </div>
    </dl>
    {recipe.cost.noCostLines > 0 && (
      <p className="muted">
        <Plural id="recipes.ingredients-section.lines-have-no-cost-and" count={recipe.cost.noCostLines}
          one="{count} ingredient has no cost and counts as $0." other="{count} ingredients have no cost and count as $0." />
      </p>
    )}
  </>;
}

export function IngredientsSection({ recipe, form, onAdd, askedServings }: {
  recipe: Recipe;
  form?: ReactNode;
  onAdd?: () => void;
  // The servings in the address (an event's link to its method and ingredients).
  askedServings: number | null;
}) {
  const servings = useServings(recipe, askedServings);
  const scaled = servings.lines;
  return (
    <Section title={<T id="recipes.ingredients-section.ingredients">Ingredients</T>}
      action={!form && recipe.lines.length > 0 && <LayoutItem id="recipes.ingredients-section.servings" name="Servings"><ServingsControl value={servings} /></LayoutItem>}>
      {form ?? (recipe.lines.length ? <>
        <ErrorText message={servings.problem} />
        <Lines recipe={recipe} scaled={scaled} pending={servings.pending} />
        {!scaled && <Totals recipe={recipe} />}
        {recipe.costHidden && (
          <p className="muted"><T id="recipes.ingredients-section.costs-are-visible-to-full">Your role can't see costs.</T></p>
        )}
      </> : (
        <EmptySection line={<T id="recipes.ingredients-section.no-ingredients-yet">No ingredients yet.</T>}
          add={<T id="recipes.ingredients-section.add-ingredients">Add Ingredients</T>} onAdd={onAdd} />
      ))}
    </Section>
  );
}
