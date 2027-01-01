import { useDeletable } from "../../app/live-edit/deletable";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";
import { Allowed, usePermissions } from "../../app/permissions";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import { recipeNotCosted, type Recipe, type RecipeInput, type RecipeKind } from "../../../shared/recipes";
import { type Unit } from "../../../shared/units";
import { canSeeField } from "../../../shared/visibility";
import { utcToBusinessTime } from "../../../shared/time";
import { counted } from "../../../shared/plural";
import { recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { Button, DataTable, FilterBar, RecordBubble, SearchInput, ErrorText } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { centsLabel, quantityLabel } from "../inventory/inventory-labels";
import { useArchivedMarks, useListLabels } from "../common/list-fields";
import { KitchenHeading } from "./kitchen-screen";
import { rowLinkTip } from "../../components/shared/row-link";
import { useBackState } from "../../app/back-state";
import { weekday } from "../events/calendar-entries";
import { RoundCheck } from "../../components/ui/round-check";
import { T, useCopy } from "../../app/copy";
import { RecipeForm } from "./recipe-form";
import { MenuItemForm } from "./menu-item-form";
import { NewRecipeMenu, RecipeKindPill, StockText } from "./recipe-kind";
import { RecipeCard } from "./recipe-card";
import "../inventory/inventory.css";

// The recipe book list: recipes and menu items in one table, with a Type
// column and chips (All, Recipes · n, Menu items · n) whose counts follow the
// other filters, and the category, allergen and dietary filters.

// Allergens, dietary tags and the category are saved as the labels of the settings
// lists; a value archived since is shown marked.
export const markedList = (values: string[], mark: (label: string) => string) =>
  values.map(mark).join(", ");

const uniqueLabels = (labels: string[]) => [...new Set(labels)];

export const yieldLabel = (recipe: Recipe) =>
  recipe.yield
    ? `${counted(Number(recipe.yield.servings), "serving")}${recipe.yield.portionSize && ` · ${recipe.yield.portionSize}`}`
    : "No Yield";

export const lineQuantity = (quantity: number | null, unit: Unit | null) =>
  quantity === null || !unit ? "As needed" : quantityLabel(quantity, unit);

export function RecipeFlags({ recipe }: { recipe: Recipe }) {
  return (
    <>
      {recipe.duplicates.length > 0 && (
        <span className="badge warning"><T id="recipes.recipe-flags.duplicate-name">Duplicate Name</T></span>
      )}
      {/* a menu item never has a yield. */}
      {recipe.kind === "recipe" && !recipe.yield && <span className="badge neutral"><T id="recipes.recipe-flags.no-yield">No Yield</T></span>}
      {!recipe.active && <span className="badge error"><T id="recipes.recipe-flags.inactive">Inactive</T></span>}
    </>
  );
}

// A recipe's cost per serving, or a menu item's cost each.
const servingCents = (recipe: Recipe) =>
  recipe.kind === "menu_item" ? recipe.costEachCents : recipe.cost?.perServingCents ?? null;

export function RecipeList() {
  const searchRecipesPlaceholder = useCopy("recipes.recipe-list.search-recipes.placeholder", "Search recipes and menu items…");
  const navigate = useNavigate();
  // Back from a recipe returns to the list as it was.
  const [search, setSearch] = useBackState("recipes.search", "");
  const [category, setCategory] = useBackState<string[]>("recipes.category", []);
  const [archived, setArchived] = useBackState("recipes.archived", false);
  // The type chips: "" is All.
  const [kind, setKind] = useBackState<RecipeKind | "">("recipes.kind", "");
  const categoryLabels = uniqueLabels(useListLabels("recipe_category"));
  const allergenLabels = uniqueLabels(useListLabels("allergen"));
  const dietaryTagLabels = uniqueLabels(useListLabels("dietary_tag"));
  const markCategory = useArchivedMarks("recipe_category");
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  const [allergen, setAllergen] = useBackState<string[]>("recipes.allergen", []);
  const [dietaryTag, setDietaryTag] = useBackState<string[]>("recipes.dietary-tag", []);
  // The menu subcategory, from the dishes on screen.
  const [subcategory, setSubcategory] = useBackState<string[]>("recipes.subcategory", []);
  const filters = useFilterSet({
    search: [search, setSearch, ""], category: [category, setCategory, []], subcategory: [subcategory, setSubcategory, []],
    allergen: [allergen, setAllergen, []], dietaryTag: [dietaryTag, setDietaryTag, []], archived: [archived, setArchived, false],
    kind: [kind, setKind, ""],
  });
  // The New menu's form open: a recipe's or a menu item's.
  const [create, setCreate] = useState<RecipeKind | null>(null);
  const recipes = useResource(
    ["recipes", { archived }],
    () => recipesApi.list({ archived }),
    { keepPrevious: true },
  );
  const deletable = useDeletable("recipe", () => recipes.reload());
  // Each filter matches any of its choices; a dish listed under
  // several menu categories matches each of them. The chips count what the
  // other filters leave, so their numbers add up to All.
  const matching = (recipes.data ?? []).filter((recipe) =>
    [recipe.name, ...recipe.lines.map((line) => line.ingredientName)].some((name) => name.toLowerCase().includes(search.toLowerCase())) &&
    (!category.length || category.includes(recipe.category) || recipe.otherCategories.some((entry) => category.includes(entry.category))) &&
    // "Free of …": recipes without any of the chosen allergens.
    !allergen.some((tag) => recipe.allergens.includes(tag)) &&
    (!dietaryTag.length || recipe.dietaryTags.some((tag) => dietaryTag.includes(tag))) &&
    (!subcategory.length || subcategory.includes(recipe.subcategory) ||
      recipe.otherCategories.some((entry) => subcategory.includes(entry.subcategory))),
  );
  const counts = {
    recipe: matching.filter((recipe) => recipe.kind === "recipe").length,
    menu_item: matching.filter((recipe) => recipe.kind === "menu_item").length,
  };
  const data = kind ? matching.filter((recipe) => recipe.kind === kind) : matching;
  const allLabel = useCopy("recipes.recipe-list.kind.all", "All");
  const recipesLabel = useCopy("recipes.recipe-list.kind.recipes", "Recipes · {count}", { count: counts.recipe });
  const menuItemsLabel = useCopy("recipes.recipe-list.kind.menu-items", "Menu Items · {count}", { count: counts.menu_item });
  const typeLabel = useCopy("recipes.recipe-list.kind.label", "Type");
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
    // Recipe or Menu item; the type is set when the row is made.
    { id: "kind", header: "Type", accessorFn: (recipe) => (recipe.kind === "recipe" ? "Recipe" : "Menu Item"),
      cell: ({ row }) => <RecipeKindPill kind={row.original.kind} /> },
    // A menu item's linked stock item and what is on hand; "—" for a recipe.
    { id: "stock", header: "Stock",
      accessorFn: (recipe) => recipe.kind !== "menu_item" ? "—" : recipe.stock ? `${recipe.stock.name} · ${Number(recipe.stock.onHand)} on hand` : "Not linked",
      cell: ({ row }) => <StockText recipe={row.original} /> },
    {
      id: "category",
      header: "Category",
      accessorFn: (recipe) => markCategory(recipe.category),
      meta: { edit: "select", canEdit: () => can("recipes.write"),
        editValue: (row) => row.category,
        editOptions: categoryLabels.map((value) => ({ value, label: markCategory(value) })),
        onEdit: (row, value) => edit(row, { category: value }) },
    },
    // The menu subcategory, edited in place like the name.
    { accessorKey: "subcategory", header: "Subcategory",
      meta: { edit: "text", canEdit: () => can("recipes.write"), onEdit: (row, value) => edit(row, { subcategory: value.trim() }) } },
    // A menu item has no yield: "—", not editable.
    { id: "yield", header: "Yield", accessorFn: (recipe) => (recipe.kind === "menu_item" ? "—" : yieldLabel(recipe)),
      meta: { edit: "number", editValue: (row) => row.yield?.servings.toString() ?? "",
        canEdit: (row) => row.kind === "recipe" && can("recipes.write"),
        onEdit: (row, value) => edit(row, { yield: value ? { servings: Number(value), portionSize: row.yield?.portionSize ?? "" } : null }) } },
    // Hidden until someone shows it; an export of the list carries it then.
    { id: "piecesPerGuest", header: "Pieces Per Guest", accessorFn: (recipe) => recipe.piecesPerGuest ?? "—", meta: { defaultHidden: true } },
    // Allergens and dietary tags show as chips; they're edited on the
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
            header: "Cost Per Serving",
            // No costed ingredient (or a menu item without a cost each)
            // reads "Not costed", not $0.00; a menu item shows its cost each.
            accessorFn: (recipe: Recipe) =>
              recipeNotCosted(recipe) ? "Not costed" : centsLabel(servingCents(recipe)),
            cell: ({ row }: { row: { original: Recipe } }) => recipeNotCosted(row.original)
              ? <span className="muted"><T id="recipes.recipe-list.not-costed">Not costed</T></span>
              : centsLabel(servingCents(row.original)),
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
  // The order: Dish, Type, Category, Subcategory, Stock, Yield, Pieces per guest, Cost
  // per serving, Allergens, Dietary, Updated, then flags.
  const order = ["name", "kind", "category", "subcategory", "stock", "yield", "piecesPerGuest", "perServing", "allergens", "dietary", "updated", "flags"];
  const keyOf = (column: ColumnDef<Recipe, unknown>) => {
    const named = column as { id?: string; accessorKey?: string };
    return named.id ?? named.accessorKey ?? "";
  };
  columns.sort((a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)));
  return (
    <>
      <KitchenHeading tab="recipes">
        <Button asChild variant="outline"><Link to="/recipes/client"><T id="recipes.recipe-list.client-recipe-book">Client Recipe Book</T></Link></Button>
        {/* the Recipes importer, for whoever may run imports (a Software Engineer). */}
        <Allowed action="imports.run">
          <Button asChild variant="outline"><Link to="/settings/imports/recipes"><T id="recipes.recipe-list.import-recipes">Import Recipes</T></Link></Button>
        </Allowed>
        {/* The header row item keeps the id the New recipe button had, so a
            saved header arrangement still places it. */}
        <Allowed action="recipes.write">
          <LayoutItem id="recipes.recipe-list.new-recipe" name="New"><NewRecipeMenu onPick={setCreate} /></LayoutItem>
        </Allowed>
      </KitchenHeading>
      <PageGrid pageKey="recipes.list">
      <Block id="list" name="List" h={24}>
      <FilterBar table="recipes.recipe-list" state={filters}>
        <FilterItem id="kind" name="Recipes or Menu Items">
          <SegmentedControl quiet label={typeLabel} value={kind} onChange={setKind}
            options={[{ value: "", label: allLabel }, { value: "recipe", label: recipesLabel }, { value: "menu_item", label: menuItemsLabel }]} />
        </FilterItem>
        <FilterItem id="search" name="Search">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={searchRecipesPlaceholder} copyId="recipes.recipe-list.search-recipes.placeholder"
          />
        </FilterItem>
        <FilterItem id="category" name="Category">
          <MultiFilter label="Category" options={categoryLabels.map((option) => ({ value: option, label: markCategory(option) }))} value={category} onChange={setCategory} />
        </FilterItem>
        <FilterItem id="subcategory" name="Subcategory">
          <MultiFilter label="Subcategory" options={subcategoryLabels.map((label) => ({ value: label, label }))} value={subcategory} onChange={setSubcategory} />
        </FilterItem>
        <FilterItem id="allergen" name="Allergen">
          <MultiFilter label="Allergen" options={allergenLabels.map((tag) => ({ value: tag, label: `Free of ${markAllergen(tag)}` }))} value={allergen} onChange={setAllergen} />
        </FilterItem>
        <FilterItem id="dietary-tag" name="Dietary Tag" keys={["dietaryTag"]}>
          <MultiFilter label="Dietary Tag" options={dietaryTagLabels.map((tag) => ({ value: tag, label: markDietaryTag(tag) }))} value={dietaryTag} onChange={setDietaryTag} />
        </FilterItem>
        <FilterItem id="archived" name="Show Archived">
          <label className="checkbox-filter">
            <RoundCheck
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />
            <T id="recipes.recipe-list.show-archived">Show Archived</T>
          </label>
        </FilterItem>
        <span className="result-count"><T id="recipes.recipe-list.recipes" values={{ dataCount: data.length }}>{"{dataCount} shown"}</T></span>
      </FilterBar>
      {recipes.error ? (
        <ErrorText message={recipes.error} />
      ) : (
        <DataTable loading={!recipes.data} search={false} selection={{ rowId: (row) => row.id, ...deletable }} copyKey="recipes.recipe-list" exportName="recipes"
          data={data}
          columns={columns}
          rowHref={(recipe) => `/recipes/${recipe.id}`}
          phoneCard={(recipe, shows) => <RecipeCard recipe={recipe} shows={shows} category={markCategory(recipe.category)}
            dietaryTags={markedList(recipe.dietaryTags, markDietaryTag)} />}
          label={<T id="recipes.recipe-list.recipes-2">recipes</T>} labelOne={<T id="recipes.recipe-list.recipes-2-one">recipe</T>}
          tip={<><T id="recipes.recipe-list.click-a-cell-to-edit">{"Click a cell to edit it; ingredients, allergens and cost are edited on the recipe (cost is calculated). Drag or Shift+click to select; Delete or Ctrl+Z."}</T> {rowLinkTip}</>}
        />
      )}
      </Block>
      </PageGrid>
      {create === "recipe" && (
        <RecipeForm
          onClose={() => setCreate(null)}
          onSaved={(recipe) => navigate(`/recipes/${recipe.id}`)}
        />
      )}
      {create === "menu_item" && (
        <MenuItemForm
          onClose={() => setCreate(null)}
          onSaved={(item) => navigate(`/recipes/${item.id}`)}
        />
      )}
    </>
  );
}
