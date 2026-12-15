import { useDeletable } from "../../app/live-edit/deletable";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Allowed, usePermissions } from "../../app/permissions";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { type ColumnDef } from "@tanstack/react-table";
import { recipeNotCosted, type Recipe, type RecipeInput } from "../../../shared/recipes";
import { type Unit } from "../../../shared/units";
import { canSeeField } from "../../../shared/visibility";
import { utcToBusinessTime } from "../../../shared/time";
import { recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { Button, DataTable, FilterBar, LoadingSkeleton, RecordBubble, SearchInput, ErrorText } from "../../components/shared";
import { centsLabel, quantityLabel } from "../inventory/inventory-labels";
import { useArchivedMarks, useListLabels } from "../common/list-fields";
import { KitchenHeading } from "./kitchen-screen";
import { rowLinkTip } from "../../components/shared/row-link";
import { useBackState } from "../../app/back-state";
import { weekday } from "../events/calendar-entries";
import { RoundCheck } from "../../components/ui/round-check";
import { T, useCopy } from "../../app/copy";
import { RecipeForm } from "./recipe-form";
import "../inventory/inventory.css";

// The recipe book list (FLOW-93), with its category, allergen and dietary filters.

// Allergens, dietary tags and the category are saved as the labels of the settings
// lists (FLOW-218); a value archived since is shown marked.
export const markedList = (values: string[], mark: (label: string) => string) =>
  values.map(mark).join(", ");

const uniqueLabels = (labels: string[]) => [...new Set(labels)];

export const yieldLabel = (recipe: Recipe) =>
  recipe.yield
    ? `${Number(recipe.yield.servings)} servings${recipe.yield.portionSize && ` · ${recipe.yield.portionSize}`}`
    : "No yield";

export const lineQuantity = (quantity: number | null, unit: Unit | null) =>
  quantity === null || !unit ? "As needed" : quantityLabel(quantity, unit);

export function RecipeFlags({ recipe }: { recipe: Recipe }) {
  return (
    <>
      {recipe.duplicates.length > 0 && (
        <span className="badge warning"><T id="recipes.recipe-flags.duplicate-name">Duplicate name</T></span>
      )}
      {!recipe.yield && <span className="badge neutral"><T id="recipes.recipe-flags.no-yield">No yield</T></span>}
      {!recipe.active && <span className="badge error"><T id="recipes.recipe-flags.inactive">Inactive</T></span>}
    </>
  );
}

export function RecipeList() {
  const searchRecipesPlaceholder = useCopy("recipes.recipe-list.search-recipes.placeholder", "Search recipes…");
  const navigate = useNavigate();
  // FLOW-614: Back from a recipe returns to the list as it was.
  const [search, setSearch] = useBackState("recipes.search", "");
  const [category, setCategory] = useBackState<string[]>("recipes.category", []);
  const [archived, setArchived] = useBackState("recipes.archived", false);
  const categoryLabels = uniqueLabels(useListLabels("recipe_category"));
  const allergenLabels = uniqueLabels(useListLabels("allergen"));
  const dietaryTagLabels = uniqueLabels(useListLabels("dietary_tag"));
  const markCategory = useArchivedMarks("recipe_category");
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  const [allergen, setAllergen] = useBackState<string[]>("recipes.allergen", []);
  const [dietaryTag, setDietaryTag] = useBackState<string[]>("recipes.dietary-tag", []);
  // FLOW-426: the menu subcategory, from the dishes on screen.
  const [subcategory, setSubcategory] = useBackState<string[]>("recipes.subcategory", []);
  const filters = useFilterSet({
    search: [search, setSearch, ""], category: [category, setCategory, []], subcategory: [subcategory, setSubcategory, []],
    allergen: [allergen, setAllergen, []], dietaryTag: [dietaryTag, setDietaryTag, []], archived: [archived, setArchived, false],
  });
  const [create, setCreate] = useState(false);
  const recipes = useResource(
    ["recipes", { archived }],
    () => recipesApi.list({ archived }),
    { keepPrevious: true },
  );
  const deletable = useDeletable("recipe", () => recipes.reload());
  // FLOW-586: each filter matches any of its choices; a dish listed under
  // several menu categories matches each of them (FLOW-426).
  const data = (recipes.data ?? []).filter((recipe) =>
    [recipe.name, ...recipe.lines.map((line) => line.ingredientName)].some((name) => name.toLowerCase().includes(search.toLowerCase())) &&
    (!category.length || category.includes(recipe.category) || recipe.otherCategories.some((entry) => category.includes(entry.category))) &&
    // "Free of …" (FLOW-267): recipes without any of the chosen allergens.
    !allergen.some((tag) => recipe.allergens.includes(tag)) &&
    (!dietaryTag.length || recipe.dietaryTags.some((tag) => dietaryTag.includes(tag))) &&
    (!subcategory.length || subcategory.includes(recipe.subcategory) ||
      recipe.otherCategories.some((entry) => subcategory.includes(entry.subcategory))),
  );
  const subcategoryLabels = [...new Set((recipes.data ?? []).flatMap((recipe) =>
    [recipe.subcategory, ...recipe.otherCategories.map((entry) => entry.subcategory)]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const { actor, can } = usePermissions();
  const costHidden = !actor || !canSeeField(actor, "internal_cost", { view: "internal_recipe" });
  const edit = async (recipe: Recipe, change: Partial<Pick<RecipeInput, "name" | "category" | "subcategory" | "yield" | "allergens" | "dietaryTags">>) => {
    const current = await recipesApi.get(recipe.id);
    await recipesApi.update(recipe.id, {
      name: current.name, category: current.category, description: current.description,
      subcategory: current.subcategory, otherCategories: current.otherCategories, allergenNote: current.allergenNote,
      lines: current.lines.map((line) => ({ id: line.id, itemId: line.itemId,
        quantity: line.quantity, unit: line.unit, prepNote: line.prepNote,
        ...(!current.costHidden && { enteredCostCents: line.enteredCostCents }) })),
      steps: current.steps, finishingNote: current.finishingNote, beoNote: current.beoNote, yield: current.yield,
      allergens: current.allergens, dietaryTags: current.dietaryTags, active: current.active,
      ...change,
    });
    recipes.reload();
  };
  const columns: ColumnDef<Recipe, unknown>[] = [
    { accessorKey: "name", header: "Dish", cell: ({ row }) => <RecordBubble kind="recipe" id={row.original.id}>{row.original.name}</RecordBubble>, meta: { edit: "text", canEdit: () => can("recipes.write"), onEdit: (row, value) => edit(row, { name: value }) } },
    {
      id: "category",
      header: "Category",
      accessorFn: (recipe) => markCategory(recipe.category),
      meta: { edit: "select", canEdit: () => can("recipes.write"),
        editValue: (row) => row.category,
        editOptions: categoryLabels.map((value) => ({ value, label: markCategory(value) })),
        onEdit: (row, value) => edit(row, { category: value }) },
    },
    // FLOW-426: the menu subcategory, edited in place like the name.
    { accessorKey: "subcategory", header: "Subcategory",
      meta: { edit: "text", canEdit: () => can("recipes.write"), onEdit: (row, value) => edit(row, { subcategory: value.trim() }) } },
    { id: "yield", header: "Yield", accessorFn: yieldLabel,
      meta: { edit: "number", editValue: (row) => row.yield?.servings.toString() ?? "",
        canEdit: () => can("recipes.write"),
        onEdit: (row, value) => edit(row, { yield: value ? { servings: Number(value), portionSize: row.yield?.portionSize ?? "" } : null }) } },
    // FLOW-267: allergens and dietary tags show as chips; they're edited on the
    // recipe, with its ingredients.
    {
      id: "allergens",
      header: "Allergens",
      accessorFn: (recipe) => markedList(recipe.allergens, markAllergen) || "—",
      cell: ({ row }) => <span className="recipe-chips">{row.original.allergens.map((tag) => <span key={tag} className="badge warning">{markAllergen(tag)}</span>)}</span>,
    },
    { id: "dietary", header: "Dietary", accessorFn: (recipe) => markedList(recipe.dietaryTags, markDietaryTag) || "—",
      cell: ({ row }) => <span className="recipe-chips">{row.original.dietaryTags.map((tag) => <span key={tag} className="badge success">{markDietaryTag(tag)}</span>)}</span> },
    ...(costHidden
      ? []
      : [
          {
            id: "perServing",
            header: "Cost per serving",
            // FLOW-730: no costed ingredient reads "Not costed", not $0.00.
            accessorFn: (recipe: Recipe) =>
              recipeNotCosted(recipe) ? "Not costed" : centsLabel(recipe.cost?.perServingCents ?? null),
            cell: ({ row }: { row: { original: Recipe } }) => recipeNotCosted(row.original)
              ? <span className="muted"><T id="recipes.recipe-list.not-costed">Not costed</T></span>
              : centsLabel(row.original.cost?.perServingCents ?? null),
          },
        ]),
    { id: "updated", header: "Updated", accessorFn: (recipe) => recipe.updatedAt,
      cell: ({ row }) => weekday(utcToBusinessTime(new Date(row.original.updatedAt)).date) },
    {
      id: "flags",
      header: "Flags",
      cell: ({ row }) => <RecipeFlags recipe={row.original} />,
    },
  ];
  // The preview's order (FLOW-267): Dish, Category, Subcategory (FLOW-426), Yield, Cost per serving,
  // Allergens, Dietary, Updated, then flags.
  const order = ["name", "category", "subcategory", "yield", "perServing", "allergens", "dietary", "updated", "flags"];
  const keyOf = (column: ColumnDef<Recipe, unknown>) => {
    const named = column as { id?: string; accessorKey?: string };
    return named.id ?? named.accessorKey ?? "";
  };
  columns.sort((a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)));
  return (
    <>
      <KitchenHeading tab="recipes">
        <Button asChild variant="outline"><Link to="/recipes/client"><T id="recipes.recipe-list.client-recipe-book">Client recipe book</T></Link></Button>
        {/* FLOW-99 AC5: the Recipes importer, for whoever may run imports (Admin). */}
        <Allowed action="imports.run">
          <Button asChild variant="outline"><Link to="/settings/imports/recipes"><T id="recipes.recipe-list.import-recipes">Import recipes</T></Link></Button>
        </Allowed>
        <Allowed action="recipes.write">
          <Button onClick={() => setCreate(true)}>
            <Plus size={16} />
            <T id="recipes.recipe-list.new-recipe">New recipe</T>
          </Button>
        </Allowed>
      </KitchenHeading>
      <PageGrid pageKey="recipes.list">
      <Block id="list" name="List" h={24}>
      <FilterBar table="recipes.recipe-list" state={filters}>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={searchRecipesPlaceholder} copyId="recipes.recipe-list.search-recipes.placeholder"
        />
        <MultiFilter label="Category" options={categoryLabels.map((option) => ({ value: option, label: markCategory(option) }))} value={category} onChange={setCategory} />
        <MultiFilter label="Subcategory" options={subcategoryLabels.map((label) => ({ value: label, label }))} value={subcategory} onChange={setSubcategory} />
        <MultiFilter label="Allergen" options={allergenLabels.map((tag) => ({ value: tag, label: `Free of ${markAllergen(tag)}` }))} value={allergen} onChange={setAllergen} />
        <MultiFilter label="Dietary tag" options={dietaryTagLabels.map((tag) => ({ value: tag, label: markDietaryTag(tag) }))} value={dietaryTag} onChange={setDietaryTag} />
        <label className="checkbox-filter">
          <RoundCheck
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          <T id="recipes.recipe-list.show-archived">Show archived</T>
        </label>
        <span className="result-count"><T id="recipes.recipe-list.recipes" values={{ dataCount: data.length }}>{"{dataCount} recipes"}</T></span>
      </FilterBar>
      {recipes.error ? (
        <ErrorText message={recipes.error} />
      ) : recipes.loading && !recipes.data ? (
        <LoadingSkeleton />
      ) : (
        <DataTable search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="recipes.recipe-list" exportName="recipes"
          data={data}
          columns={columns}
          rowHref={(recipe) => `/recipes/${recipe.id}`}
          label={<T id="recipes.recipe-list.recipes-2">recipes</T>}
          tip={<><T id="recipes.recipe-list.click-a-cell-to-edit">{"Click a cell to edit it; ingredients, allergens and cost are edited on the recipe (cost is calculated). Drag or Shift+click to select; Delete or Ctrl+Z."}</T> {rowLinkTip}</>}
        />
      )}
      </Block>
      </PageGrid>
      {create && (
        <RecipeForm
          onClose={() => setCreate(false)}
          onSaved={(recipe) => navigate(`/recipes/${recipe.id}`)}
        />
      )}
    </>
  );
}
