import { ChefHat, Package, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { recipeKindLabels, type Recipe, type RecipeKind, type RecipeStock } from "../../../shared/recipes";
import { LabelT, T } from "../../app/copy";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { quantityLabel } from "../inventory/inventory-labels";
import "./recipe-kind.css";

// The two types of row in the recipe book, Recipe and Menu item: the type
// pill the list, the pages and the pickers show, the stock link's wording and
// the header's New menu.

const kindIcons: Record<RecipeKind, ReactNode> = {
  recipe: <ChefHat size={13} aria-hidden />,
  menu_item: <Package size={13} aria-hidden />,
};

// "Recipe" in green or "Menu item" in grey, always with its word.
export function RecipeKindPill({ kind }: { kind: RecipeKind }) {
  return <span className={kindPillClass(kind)} data-kind={kind}><RecipeKindName kind={kind} /></span>;
}
export const kindPillClass = (kind: RecipeKind) => `pill recipe-kind-pill ${kind === "recipe" ? "pill--success" : "pill--neutral"}`;
export function RecipeKindName({ kind }: { kind: RecipeKind }) {
  return <>{kindIcons[kind]}<LabelT id="recipes.kind" value={kind}>{recipeKindLabels[kind]}</LabelT></>;
}

// What is on hand of a linked stock item, e.g. "96 on hand" (in its stock
// unit when that isn't "each").
export function onHandLabel(stock: RecipeStock): ReactNode {
  const amount = stock.unit === "each" ? String(Number(stock.onHand)) : quantityLabel(stock.onHand, stock.unit);
  return <T id="recipes.stock.on-hand" values={{ amount }}>{"{amount} on hand"}</T>;
}

// The Stock column and facts: "Kettle chips · 96 on hand", "Not linked" for
// a menu item without one, and "—" for a recipe.
export function StockText({ recipe }: { recipe: Pick<Recipe, "kind" | "stock"> }) {
  if (recipe.kind !== "menu_item") return <>—</>;
  if (!recipe.stock) return <span className="muted"><T id="recipes.stock.not-linked">Not linked</T></span>;
  return <>{recipe.stock.name} · {onHandLabel(recipe.stock)}</>;
}

// The header's New menu: Recipe or Menu item, with no hint text.
export function NewRecipeMenu({ onPick }: { onPick: (kind: RecipeKind) => void }) {
  return (
    <Dropdown variant="primary" aria-label="New" value=""
      summary={<><Plus size={16} aria-hidden /><T id="recipes.new-menu.new">New</T></>}
      options={(["recipe", "menu_item"] as const).map((kind) => ({
        value: kind,
        text: recipeKindLabels[kind],
        label: <span className="recipe-kind-option">{kindIcons[kind]}<LabelT id="recipes.new-menu" value={kind}>{recipeKindLabels[kind]}</LabelT></span>,
      }))}
      onValueChange={(kind) => kind && onPick(kind as RecipeKind)} />
  );
}

// A recipe or menu item in a menu's dish picker: its name with its type
// pill, searched by name, so both types sit in one list.
export const recipePickOption = (dish: Pick<Recipe, "id" | "name" | "kind">): DropdownOption => ({
  value: dish.id,
  text: dish.name,
  // The space keeps the option's name "Garden salad Recipe".
  label: <span className="recipe-pick">{dish.name}{" "}<RecipeKindPill kind={dish.kind} /></span>,
});
