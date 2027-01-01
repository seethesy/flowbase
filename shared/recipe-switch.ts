import { z } from "zod";
import { recipeKindSchema, type Recipe } from "./recipes";
import { versionSchema } from "./schema-primitives";

// Changing a row's type between Recipe and Menu Item. A normal save keeps the
// type; this is the one action that changes it, and it deletes what the other
// type can't hold. `updatedAt` is the version the person was warned about: a
// row that changed since is refused, so nothing they didn't see is deleted.
export const recipeSwitchSchema = versionSchema.extend({ kind: recipeKindSchema }).strict();
export type RecipeSwitch = z.infer<typeof recipeSwitchSchema>;

// What a switch deletes. A recipe loses its ingredients, directions and yield
// (with its portion size); a menu item its stock link or its typed cost each.
export type SwitchLoss =
  | { kind: "ingredients" | "directions"; count: number }
  | { kind: "yield" }
  | { kind: "stock"; name: string }
  | { kind: "cost" }
  // The viewer can't see costs, so a typed one can only be mentioned.
  | { kind: "hidden-cost" };

export function switchLosses(recipe: Pick<Recipe, "kind" | "lines" | "steps" | "yield" | "stock" | "costEachCents" | "costHidden">): SwitchLoss[] {
  const losses: SwitchLoss[] = [];
  if (recipe.kind === "recipe") {
    if (recipe.lines.length) losses.push({ kind: "ingredients", count: recipe.lines.length });
    if (recipe.steps.length) losses.push({ kind: "directions", count: recipe.steps.length });
    if (recipe.yield) losses.push({ kind: "yield" });
    return losses;
  }
  if (recipe.stock) losses.push({ kind: "stock", name: recipe.stock.name });
  // A linked item's cost each is the stock item's own, which stays.
  else if (recipe.costHidden) losses.push({ kind: "hidden-cost" });
  else if (recipe.costEachCents !== null) losses.push({ kind: "cost" });
  return losses;
}
