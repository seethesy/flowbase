import { ChefHat, Package } from "lucide-react";
import type { Recipe } from "../../../shared/recipes";
import { PhoneCard, type CardShows } from "../../components/shared";
import { RecordPhoto } from "../common/record-photo";
import { RecipeKindPill } from "./recipe-kind";

// A row of the recipe list on a phone: the dish's photo and name, whether it is a
// recipe or a menu item, its course and its dietary tags.
export function RecipeCard({ recipe, shows, category, dietaryTags }: {
  recipe: Recipe;
  shows: CardShows;
  // As the list words them (an archived one is marked).
  category: string;
  dietaryTags: string;
}) {
  return (
    <PhoneCard picture={<RecordPhoto recordType="recipe" id={recipe.id} icon={recipe.kind === "recipe" ? ChefHat : Package} />}
      title={recipe.name} href={`/recipes/${recipe.id}`}
      badge={shows("kind") && <RecipeKindPill kind={recipe.kind} />}
      facts={[shows("category") && category, shows("dietary") && dietaryTags]} />
  );
}
