import { PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Allowed, usePermissions } from "../../app/permissions";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Pencil } from "lucide-react";
import { lineCostSourceLabels, menuCategoryLabel, recipeNotCosted, type Recipe, type ScaledRecipe } from "../../../shared/recipes";
import { recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { useOpenFor, useStateFor } from "../../app/useOpenFor";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { Button, ConfirmationDialog, FormField, LoadingSkeleton, Section, ErrorText } from "../../components/shared";
import { Attachments } from "../common/attachments";
import { centsLabel, quantityLabel } from "../inventory/inventory-labels";
import { useArchivedMarks } from "../common/list-fields";
import { Plural, T, LabelT } from "../../app/copy";
import { RecipeFlags, lineQuantity, markedList } from "./recipe-list";
import { RecipeForm, type RecipePart } from "./recipe-form";
import "../inventory/inventory.css";
import { AssociatedItemsSection } from "../inventory/associated-items-section";

// A recipe's page in the recipe book (FLOW-93): one record per dish, with its cost
// (FLOW-94), allergens and dietary tags (FLOW-95) and a scaling tool (FLOW-98). The
// API works costs out from the ingredients on every read; allergens and tags are
// set on the dish. The list is in recipe-list.tsx and the form in recipe-form.tsx.

function CategoryBadge({ category }: { category: string }) {
  const mark = useArchivedMarks("recipe_category");
  return <span className="badge neutral">{mark(category)}</span>;
}

function TagsSection({ recipe, action, form }: { recipe: Recipe; action?: ReactNode; form?: ReactNode }) {
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  return (
    <Section title={<T id="recipes.tags-section.allergens-and-dietary-tags">Allergens and dietary tags</T>} action={action}>
      {form ?? <>
      <small><T id="recipes.tags-section.allergens">Allergens</T></small>
      <p>{markedList(recipe.allergens, markAllergen) || <T id="recipes.tags-section.none">None</T>}</p>
      {/* FLOW-426: the note beside the allergen tags. */}
      {recipe.allergenNote && <>
        <small><T id="recipes.tags-section.allergen-note">Allergen note</T></small>
        <p className="recipe-allergen-note">{recipe.allergenNote}</p>
      </>}
      <small><T id="recipes.tags-section.dietary-tags">Dietary tags</T></small>
      <p>{markedList(recipe.dietaryTags, markDietaryTag) || <T id="recipes.tags-section.none">None</T>}</p>
      </>}
    </Section>
  );
}

function IngredientsSection({ recipe, action, form }: { recipe: Recipe; action?: ReactNode; form?: ReactNode }) {
  // FLOW-730: no ingredient has a cost.
  const notCosted = recipeNotCosted(recipe);
  return (
    <Section title={<T id="recipes.ingredients-section.ingredients">Ingredients</T>} action={action}>
      {form ?? <>
      {recipe.lines.length ? (
        <table className="stock-table">
          <thead>
            <tr>
              <th><T id="recipes.ingredients-section.ingredient">Ingredient</T></th>
              <th><T id="recipes.ingredients-section.quantity">Quantity</T></th>
              <th><T id="recipes.ingredients-section.prep">Prep</T></th>
              {!recipe.costHidden && (
                <>
                  <th><T id="recipes.ingredients-section.cost">Cost</T></th>
                  <th><T id="recipes.ingredients-section.source">Source</T></th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {recipe.lines.map((line) => (
              <tr key={line.id}>
                <td>
                  <RecordBubble kind="item" id={line.itemId}>
                    {line.ingredientName}
                  </RecordBubble>
                  {line.ingredientArchived && <T id="recipes.ingredients-section.archived">{" (archived)"}</T>}
                </td>
                <td>{lineQuantity(line.quantity, line.unit)}</td>
                <td>{line.prepNote || "—"}</td>
                {line.cost && (
                  <>
                    <td>{centsLabel(line.cost.cents)}</td>
                    <td>
                      <span
                        className={`badge ${line.cost.source === "none" ? "warning" : line.cost.source === "entered" ? "neutral" : "success"}`}
                        title={line.cost.problem ?? undefined}
                      >
                        <LabelT id="labels.line-cost-source" value={line.cost.source}>{lineCostSourceLabels[line.cost.source]}</LabelT>
                      </span>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
          {recipe.cost && (
            <tfoot>
              <tr>
                <th colSpan={3}><T id="recipes.ingredients-section.batch-cost">Batch cost</T></th>
                <th colSpan={2}>{notCosted ? <T id="recipes.ingredients-section.not-costed">Not costed</T> : centsLabel(recipe.cost.batchCents)}</th>
              </tr>
              <tr>
                <th colSpan={3}><T id="recipes.ingredients-section.per-serving">Per serving</T></th>
                <th colSpan={2}>
                  {notCosted
                    ? <T id="recipes.ingredients-section.not-costed">Not costed</T>
                    : recipe.cost.perServingCents === null
                    ? <T id="recipes.ingredients-section.needs-a-yield">Needs a yield</T>
                    : centsLabel(recipe.cost.perServingCents)}
                </th>
              </tr>
            </tfoot>
          )}
        </table>
      ) : (
        <p className="muted"><T id="recipes.ingredients-section.no-ingredients-yet">No ingredients yet.</T></p>
      )}
      {recipe.cost && recipe.cost.noCostLines > 0 && (
        <p className="muted">
          <Plural id="recipes.ingredients-section.lines-have-no-cost-and" count={recipe.cost.noCostLines} one="{count} line has no cost and count as $0." other="{count} lines have no cost and count as $0." />
        </p>
      )}
      {recipe.costHidden && (
        <p className="muted"><T id="recipes.ingredients-section.costs-are-visible-to-full">Your role can't see costs.</T></p>
      )}
      </>}
    </Section>
  );
}

function ScaleSection({ recipe, requestedServings }: { recipe: Recipe; requestedServings: number | null }) {
  const [servings, setServings] = useState(
    requestedServings !== null ? String(requestedServings) : recipe.yield ? String(recipe.yield.servings) : "",
  );
  const [result, setResult] = useState<ScaledRecipe | null>(null);
  const [error, setError] = useState("");
  const scale = async () => {
    setError("");
    try {
      setResult(await recipesApi.scale(recipe.id, Number(servings)));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (requestedServings === null) return;
    void recipesApi.scale(recipe.id, requestedServings).then(setResult, (cause: Error) => setError(cause.message));
  }, [recipe.id, requestedServings]);
  return (
    <section id="scale"><Section title={<T id="recipes.scale-section.scale">Scale</T>}>
      <form
        className="inline-row"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void scale();
        }}
      >
        <FormField label={<T id="recipes.scale-section.servings">Servings</T>}>
          <input
            type="number"
            min="1"
            step="any"
            value={servings}
            onChange={(e) => setServings(e.target.value)}
          />
        </FormField>
        <Button type="submit" variant="outline">
          <T id="recipes.scale-section.scale">Scale</T>
        </Button>
      </form>
      <ErrorText message={error} />
      {result && !result.ok && (
        <p role="status" className="error-message">
          <AlertTriangle size={14} /> {result.message}
        </p>
      )}
      {result?.ok && (
        <table className="stock-table" aria-label="Scaled ingredients">
          <thead>
            <tr>
              <th><T id="recipes.scale-section.ingredient">Ingredient</T></th>
              <th><T id="recipes.scale-section.quantity">Quantity</T></th>
              <th><T id="recipes.scale-section.purchase-units">Purchase units</T></th>
            </tr>
          </thead>
          <tbody>
            {result.lines.map((line, index) => (
              <tr key={line.lineId ?? index}>
                <td>{line.ingredientName}</td>
                <td>{lineQuantity(line.quantity, line.unit)}</td>
                <td>
                  {line.asNeeded
                    ? "—"
                    : line.purchaseQuantity !== null && line.purchaseUnit
                      ? quantityLabel(line.purchaseQuantity, line.purchaseUnit)
                      : (line.problem ?? "—")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section></section>
  );
}

export function RecipeDetail() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const requested = Number(searchParams.get("servings"));
  const requestedServings = Number.isFinite(requested) && requested > 0 && searchParams.has("servings") ? requested : null;
  const navigate = useNavigate();
  const recipe = useResource(["recipes", id], () => recipesApi.get(id));
  // FLOW-607: card edit. The card being edited, if any (it belongs to the
  // recipe it was opened on, FLOW-197); editing no longer opens a drawer.
  const [editing, setEditing] = useStateFor<RecipePart | null>(id, null);
  const [archive, setArchive] = useOpenFor(id);
  const { can } = usePermissions();
  const back = (
    <TrailBackLink to="/recipes">
      <T id="recipes.recipe-detail.recipe-book">← Recipe book</T>
    </TrailBackLink>
  );
  // FLOW-717: a 403 is the no-access page; other errors keep the error line.
  if (recipe.error)
    return <RecordLoadError load={recipe} backTo="/recipes" trail={back}
      title={<T id="recipes.recipe-detail.no-access">You can't open this recipe</T>} />;
  const r = recipe.data;
  if (!r) return <LoadingSkeleton />;
  const editButton = (part: RecipePart) => editing ? null : (
    <Allowed action="recipes.write">
      <Button variant="outline" onClick={() => setEditing(part)}>
        <Pencil size={14} />
        <T id="recipes.recipe-detail.edit">Edit</T>
      </Button>
    </Allowed>
  );
  const form = (part: RecipePart) => editing === part
    ? <RecipeForm recipe={r} part={part} onClose={() => setEditing(null)} onSaved={recipe.replace} />
    : null;
  return (
    <>
      {back}
      <div className="record-heading record-page-heading">
      <PageHeader pageKey="recipes.detail" title={r.name} titleAside={<>
        {r.archivedAt && <span className="badge error"><T id="recipes.recipe-detail.archived">Archived</T></span>}
        <RecipeFlags recipe={r} />
      </>}>
        {/* The record header rule: Kitchen card, then Archive (Restore once
            archived), under More. */}
        <RecordHeaderActions more={[
          { id: "kitchen-card", text: "Kitchen card", label: <T id="recipes.recipe-detail.kitchen-card">Kitchen card</T>,
            onSelect: () => navigate(`/print/recipes/${r.id}`) },
          can("recipes.write") && (r.archivedAt
            ? { id: "restore", kind: "restore", text: "Restore", label: <T id="recipes.recipe-detail.restore">Restore</T>,
                onSelect: async () => {
                  recipe.replace(await recipesApi.setArchived(r.id, false));
                  void queryClient.invalidateQueries({ queryKey: ["recipes"] });
                } }
            : { id: "archive", kind: "destructive", text: "Archive", label: <T id="recipes.recipe-detail.archive">Archive</T>,
                onSelect: () => setArchive(true) }),
        ]} />
      </PageHeader>
      </div>
      {r.duplicates.length > 0 && (
        <p role="status" className="error-message">
          <AlertTriangle size={14} /><T id="recipes.recipe-detail.another-dish-in-this-category">{" Another dish in this category has the same name: "}</T>
          {r.duplicates.map((other, index) => (
            <span key={other.id}>
              {index > 0 && ", "}
              <RecordBubble kind="recipe" id={other.id}>{other.name}</RecordBubble>
            </span>
          ))}
        </p>
      )}
      <RecordPageLayout pageKey="recipes.detail">
      <PageGrid pageKey="recipes.detail"
        columns={{ above: ["at-a-glance"], columns: [["ingredients", "method"], ["dish", "tags", "scale", "associated-items", "photos"]], weights: [2, 1] }}>
      <Block id="at-a-glance" name="At a glance" h={4}>
        <AtAGlance source="recipes" row={r as unknown as Record<string, unknown>}
          labels={{ category: <T id="recipes.glance.course">Course</T> }}
          values={{
            category: <CategoryBadge category={r.category} />,
            yield: r.yield ? <T id="recipes.recipe-detail.servings" values={{ Number: Number(r.yield.servings) }}>{"{Number} servings"}</T> : <T id="recipes.recipe-detail.not-set">Not set</T>,
            // Costs are full-time staff only (F-01-04): no tile without one.
            costPerServing: r.costHidden || !r.cost ? null
              : recipeNotCosted(r) ? <T id="recipes.ingredients-section.not-costed">Not costed</T>
              : r.cost.perServingCents === null ? <T id="recipes.ingredients-section.needs-a-yield">Needs a yield</T> : centsLabel(r.cost.perServingCents),
          }}
          sublines={{
            category: r.subcategory || undefined,
            yield: r.yield?.portionSize || undefined,
            costPerServing: r.cost && !r.costHidden && !recipeNotCosted(r) && <T id="recipes.glance.batch" values={{ cost: centsLabel(r.cost.batchCents) }}>{"Batch {cost}"}</T>,
          }} />
      </Block>
      <Block id="dish" name="Dish" w={6} h={10}>
        <Section title={<T id="recipes.recipe-detail.dish">Dish</T>} action={editButton("dish")}>
          {form("dish") ?? <>
          <small><T id="recipes.recipe-detail.description">Description</T></small>
          <p>{r.description || "—"}</p>
          {/* FLOW-841: the starting note of the dish's lines on new BEOs. */}
          <small><T id="recipes.recipe-detail.beo-note">BEO note</T></small>
          <p className="recipe-beo-note">{r.beoNote || "—"}</p>
          {/* FLOW-426: the subcategory and every other menu category. */}
          <small><T id="recipes.recipe-detail.category">Category</T></small>
          <p>
            <CategoryBadge category={r.category} />
            {r.subcategory && <span className="badge neutral">{r.subcategory}</span>}
          </p>
          {r.otherCategories.length > 0 && <p className="recipe-other-categories">
            <T id="recipes.recipe-detail.also-listed-under" values={{ categories: r.otherCategories.map(menuCategoryLabel).join(", ") }}>{"Also listed under {categories}"}</T>
          </p>}
          <small><T id="recipes.recipe-detail.yield">Yield</T></small>
          <p>{r.yield ? <T id="recipes.recipe-detail.servings" values={{ Number: Number(r.yield.servings) }}>{"{Number} servings"}</T> : <T id="recipes.recipe-detail.not-set">Not set</T>}</p>
          <small><T id="recipes.recipe-detail.portion-size">Portion size</T></small>
          <p>{r.yield?.portionSize || "—"}</p>
          </>}
        </Section>
      </Block>
      <Block id="tags" name="Allergens and dietary tags" w={6} h={10}><TagsSection recipe={r} action={editButton("tags")} form={form("tags")} /></Block>
      <Block id="ingredients" name="Ingredients" h={16}><IngredientsSection recipe={r} action={editButton("ingredients")} form={form("ingredients")} /></Block>
      <Block id="associated-items" name="Associated items" h={18}><AssociatedItemsSection source="recipe" id={r.id} /></Block>
      <Block id="method" name="Method" h={12}>
      <Section title={<T id="recipes.recipe-detail.method">Method</T>} action={editButton("method")}>
        {form("method") ?? <>
        {r.steps.length ? (
          <ol>
            {r.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        ) : (
          <p className="muted"><T id="recipes.recipe-detail.no-method-yet">No method yet.</T></p>
        )}
        {r.finishingNote && (
          <p>
            <strong><T id="recipes.recipe-detail.finish">Finish:</T></strong> {r.finishingNote}
          </p>
        )}
        </>}
      </Section>
      </Block>
      <Block id="scale" name="Scale" h={12}>
      <ScaleSection key={`${r.updatedAt}:${requestedServings ?? ""}`} recipe={r} requestedServings={requestedServings} />
      </Block>
      <Block id="photos" name="Photos" h={8}><Attachments recordType="recipe" recordId={r.id} title="Photos" /></Block>
      </PageGrid>
      </RecordPageLayout>
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="recipes.recipe-detail.archive-this-recipe">Archive this recipe?</T>}
        onConfirm={async () => {
          await recipesApi.setArchived(r.id, true);
          void queryClient.invalidateQueries({ queryKey: ["recipes"] });
          setArchive(false);
          navigate("/recipes");
        }}
      >
        <T id="recipes.recipe-detail.will-be-hidden-from-the" values={{ name: r.name }}>{"{name} will be hidden from the recipe book."}</T>
      </ConfirmationDialog>
    </>
  );
}
