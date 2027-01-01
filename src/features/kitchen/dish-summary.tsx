import type { ReactNode } from "react";
import { menuCategoryLabel, type Recipe } from "../../../shared/recipes";
import { T } from "../../app/copy";
import { GuestTags } from "../common/guest-restrictions";
import { useArchivedMarks } from "../common/list-fields";
import { DishPhotos, useDishPhotos } from "./dish-photos";
import "./dish-summary.css";

// The summary card at the top of a recipe's and a menu item's page: the photos
// at the left, and at the right the description, its categories, the page's
// row of facts, the allergens with their note and the dietary tags. In the
// page's Edit the text is its inputs (`form`) and the photos stay. It stands in
// the page's At a Glance block, so an Admin places it, and on a recipe chooses
// its facts, as on any record page.
export function DishSummary({ recipe, facts, form }: { recipe: Recipe; facts: ReactNode; form?: ReactNode }) {
  const photos = useDishPhotos(recipe.id);
  return (
    <section className="panel dish-summary" aria-label="Summary" data-editing={form ? true : undefined}>
      <div className={photos.any ? "dish-summary__columns" : "dish-summary__columns dish-summary__columns--text"}>
        {photos.any && <DishPhotos photos={photos} />}
        <div className="dish-summary__text">
          {form ?? <>
            <Categories recipe={recipe} />
            {facts}
            <Tags recipe={recipe} />
          </>}
        </div>
      </div>
    </section>
  );
}

function Categories({ recipe }: { recipe: Recipe }) {
  const markCategory = useArchivedMarks("recipe_category");
  return (
    <div className="dish-summary__lead">
      {recipe.description && <p className="dish-summary__description">{recipe.description}</p>}
      <p className="dish-summary__categories">
        <span className="badge neutral">{markCategory(recipe.category)}</span>
        {recipe.subcategory && <span className="badge neutral">{recipe.subcategory}</span>}
        {recipe.otherCategories.length > 0 && <span className="muted">
          <T id="recipes.recipe-detail.also-listed-under" values={{ categories: recipe.otherCategories.map(menuCategoryLabel).join(", ") }}>{"Also listed under {categories}"}</T>
        </span>}
      </p>
    </div>
  );
}

function Tags({ recipe }: { recipe: Recipe }) {
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  const none = <p className="muted"><T id="recipes.tags-section.none">None</T></p>;
  return (
    <div className="dish-summary__tags">
      <div data-dish-tags="allergens">
        <h3><T id="recipes.tags-section.allergens">Allergens</T></h3>
        {recipe.allergens.length > 0 ? <GuestTags tone="allergy" labels={recipe.allergens.map(markAllergen)} /> : none}
        {recipe.allergenNote && <p className="dish-summary__note">{recipe.allergenNote}</p>}
      </div>
      <div data-dish-tags="dietary">
        <h3><T id="recipes.summary.dietary">Dietary</T></h3>
        {recipe.dietaryTags.length > 0 ? <GuestTags tone="dietary" labels={recipe.dietaryTags.map(markDietaryTag)} /> : none}
      </div>
    </div>
  );
}
