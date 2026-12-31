import { PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { EditingMark, PageEditActions, PartlySaved, RecordTitleInput, usePageEdit, type PageEdit } from "../../components/shared/page-edit";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { AlertTriangle } from "lucide-react";
import { lineCostSourceLabels, menuCategoryLabel, recipeNotCosted, type Recipe, type ScaledRecipe } from "../../../shared/recipes";
import { JumpLinks, JumpTarget } from "../../components/shared/jump-links";
import { recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { useOpenFor } from "../../app/useOpenFor";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { Button, ConfirmationDialog, FormField, Section, ErrorText } from "../../components/shared";
import { centsLabel, quantityLabel } from "../inventory/inventory-labels";
import { useArchivedMarks } from "../common/list-fields";
import { Plural, T, LabelT } from "../../app/copy";
import { RecipeFlags, lineQuantity, markedList } from "./recipe-list";
import {
  recipeChecks, recipeDraftOf, recipeInputOf, RecipeDishFields, RecipeIngredientFields, RecipeMethodFields, RecipeNoteFields, RecipeTagFields,
  type RecipeDraft, type RecipeDraftEdit,
} from "./recipe-form";
import { RecipeKindSwitch } from "./recipe-kind-switch";
import { EmptySection, jumpLinks, NotesSection, PhotosSection, sectionIds, type RecipeResource } from "./recipe-sections";
import { MenuItemPage } from "./menu-item-detail";
import "../inventory/inventory.css";
import {
  associatedChanged, associatedInputOf, associatedProblem, associatedRowsOf, AssociatedItemsSection,
  type AssociatedItemView, type AssociatedRow,
} from "../inventory/associated-items-section";
import { associatedItemsApi } from "../../services/associated-items";

// A recipe's page in the recipe book: one record per dish, with its cost,
// allergens and dietary tags and a scaling tool. The
// API works costs out from the ingredients on every read; allergens and tags are
// set on the dish. The list is in recipe-list.tsx and the form in recipe-form.tsx.
// Under the header, jump links lead to Ingredients, Directions, Notes, Photos
// and Associated items, the main column's sections in that order. A menu
// item's page (same address) is menu-item-detail.tsx.

function CategoryBadge({ category }: { category: string }) {
  const mark = useArchivedMarks("recipe_category");
  return <span className="badge neutral">{mark(category)}</span>;
}

// The record the page's Edit starts from: the recipe with its associated items
// (null when they couldn't load), and the draft of both.
type RecipeRecord = Recipe & { associated: AssociatedItemView[] | null };
type RecipePageDraft = RecipeDraft & { associated: AssociatedRow[] | null };

function TagsSection({ recipe, form }: { recipe: Recipe; form?: ReactNode }) {
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  return (
    <Section title={<T id="recipes.tags-section.allergens-and-dietary-tags">Allergens and Dietary Tags</T>}>
      {form ?? <>
      <small><T id="recipes.tags-section.allergens">Allergens</T></small>
      <p>{markedList(recipe.allergens, markAllergen) || <T id="recipes.tags-section.none">None</T>}</p>
      {/* the note beside the allergen tags. */}
      {recipe.allergenNote && <>
        <small><T id="recipes.tags-section.allergen-note">Allergen Note</T></small>
        <p className="recipe-allergen-note">{recipe.allergenNote}</p>
      </>}
      <small><T id="recipes.tags-section.dietary-tags">Dietary Tags</T></small>
      <p>{markedList(recipe.dietaryTags, markDietaryTag) || <T id="recipes.tags-section.none">None</T>}</p>
      </>}
    </Section>
  );
}

function IngredientsSection({ recipe, form, onAdd }: { recipe: Recipe; form?: ReactNode; onAdd?: () => void }) {
  // No ingredient has a cost.
  const notCosted = recipeNotCosted(recipe);
  return (
    <JumpTarget id={sectionIds.ingredients}>
    <Section title={<T id="recipes.ingredients-section.ingredients">Ingredients</T>}>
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
                <th colSpan={3}><T id="recipes.ingredients-section.batch-cost">Batch Cost</T></th>
                <th colSpan={2}>{notCosted ? <T id="recipes.ingredients-section.not-costed">Not costed</T> : centsLabel(recipe.cost.batchCents)}</th>
              </tr>
              <tr>
                <th colSpan={3}><T id="recipes.ingredients-section.per-serving">Per Serving</T></th>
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
        <EmptySection line={<T id="recipes.ingredients-section.no-ingredients-yet">No ingredients yet.</T>}
          add={<T id="recipes.ingredients-section.add-ingredients">Add Ingredients</T>} onAdd={onAdd} />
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
    </JumpTarget>
  );
}

// Directions: the numbered steps.
function DirectionsSection({ recipe, form, onAdd }: { recipe: Recipe; form?: ReactNode; onAdd?: () => void }) {
  return (
    <JumpTarget id={sectionIds.directions}>
      <Section title={<T id="recipes.recipe-detail.directions">Directions</T>}>
        {form ?? (recipe.steps.length ? (
          <ol>
            {recipe.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        ) : (
          <EmptySection line={<T id="recipes.recipe-detail.no-directions-yet">No directions yet.</T>}
            add={<T id="recipes.recipe-detail.add-directions">Add Directions</T>} onAdd={onAdd} />
        ))}
      </Section>
    </JumpTarget>
  );
}

// Scale is a calculator: its Servings is never part of the page's draft, so it
// works the same in and out of Edit and never marks the page changed.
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
        <table className="stock-table" aria-label="Scaled Ingredients">
          <thead>
            <tr>
              <th><T id="recipes.scale-section.ingredient">Ingredient</T></th>
              <th><T id="recipes.scale-section.quantity">Quantity</T></th>
              <th><T id="recipes.scale-section.purchase-units">Purchase Units</T></th>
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

// The page's code-default columns, for its grid and its placeholder: the
// jump links' sections in order in the wide column, the dish, its tags and
// Scale in the rail.
const recipeColumns = { above: ["at-a-glance"], columns: [["ingredients", "method", "notes", "photos", "associated-items"], ["dish", "tags", "scale"]], weights: [2, 1] };

// /recipes/<id>: a recipe's page, or a menu item's.
export function RecipeDetail() {
  const { id = "" } = useParams();
  const recipe = useResource(["recipes", id], () => recipesApi.get(id));
  // The menu item just switched to a recipe here: its page opens in Edit.
  const [switched, setSwitched] = useState("");
  const onSwitched = (next: Recipe) => {
    setSwitched(next.kind === "recipe" ? next.id : "");
    recipe.replace(next);
  };
  const back = (
    <TrailBackLink to="/recipes">
      <T id="recipes.recipe-detail.recipe-book">← Recipe Book</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; other errors keep the error line.
  if (recipe.error)
    return <RecordLoadError load={recipe} backTo="/recipes" trail={back}
      title={<T id="recipes.recipe-detail.no-access">You can't open this recipe</T>} />;
  if (!recipe.data) return <RecordPlaceholder pageKey="recipes.detail" columns={recipeColumns} />;
  return recipe.data.kind === "menu_item"
    ? <MenuItemPage key={id} item={recipe} back={back} onSwitched={onSwitched} />
    : <RecipePage key={id} recipe={recipe} back={back} onSwitched={onSwitched} startInEdit={switched === id} />;
}

// A recipe that was a menu item a moment ago has nothing to cook from yet: its
// page opens in Edit, once, at Ingredients.
function useStartAtIngredients(wanted: boolean, edit: Pick<PageEdit<RecipePageDraft>, "ready" | "editing" | "start">) {
  const step = useRef<"start" | "focus" | "done">("start");
  const { ready, editing, start } = edit;
  useEffect(() => {
    if (!wanted || step.current === "done") return;
    if (step.current === "start" && ready) {
      step.current = "focus";
      start();
    } else if (step.current === "focus" && editing) {
      step.current = "done";
      const card = document.getElementById(sectionIds.ingredients);
      card?.scrollIntoView({ block: "center" });
      card?.querySelector<HTMLElement>(".card-edit-form button")?.focus({ preventScroll: true });
    }
  }, [wanted, ready, editing, start]);
}

function RecipePage({ recipe, back, onSwitched, startInEdit }: {
  recipe: RecipeResource;
  back: ReactNode;
  onSwitched: (next: Recipe) => void;
  startInEdit: boolean;
}) {
  const id = recipe.data!.id;
  const [searchParams] = useSearchParams();
  const requested = Number(searchParams.get("servings"));
  const requestedServings = Number.isFinite(requested) && requested > 0 && searchParams.has("servings") ? requested : null;
  const navigate = useNavigate();
  const associated = useResource(["associated-items", "recipe", id], () => associatedItemsApi.list("recipe", id));
  const [archive, setArchive] = useOpenFor(id);
  const { can } = usePermissions();
  // Edit waits for the associated items (or their error).
  const record: RecipeRecord | undefined = recipe.data && (associated.data || associated.error)
    ? { ...recipe.data, associated: associated.data ?? null }
    : undefined;
  // One Edit for the page (as on the client page): Dish,
  // Ingredients, Method, Allergens and dietary tags and Associated items at
  // once. The recipe saves first, then the associated items; calculated costs
  // and Scale stay as they are.
  const edit = usePageEdit<RecipeRecord, RecipePageDraft>({
    record,
    canEdit: can("recipes.write"),
    draftOf: (current) => ({ ...recipeDraftOf(current), associated: associatedRowsOf(current.associated) }),
    checks: [...recipeChecks, (draft) => associatedProblem(draft.associated)],
    save: async (base, draft) => {
      const { associated: rows, ...recipeDraft } = draft;
      let result: RecipeRecord = base;
      if (JSON.stringify(recipeDraft) !== JSON.stringify(recipeDraftOf(base))) {
        result = { ...(await recipesApi.update(base.id, recipeInputOf(recipeDraft, base, !base.costHidden))), associated: base.associated };
        void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      }
      if (rows && associatedChanged(rows, base.associated)) {
        try {
          result = { ...result, associated: await associatedItemsApi.save("recipe", base.id, associatedInputOf(rows)) };
        } catch (cause) {
          if (result !== base) throw new PartlySaved(result, cause);
          throw cause;
        }
      }
      return result;
    },
    load: async (recipeId) => ({ ...(await recipesApi.get(recipeId)), associated: await associatedItemsApi.list("recipe", recipeId) }),
    onSaved: ({ associated: rows, ...next }) => {
      recipe.replace(next);
      if (rows) associated.replace(rows);
    },
    what: "recipe",
  });
  useStartAtIngredients(startInEdit, edit);
  const r = recipe.data!;
  const { draft } = edit;
  // An empty section's add action starts the page's Edit.
  const onAdd = edit.canEdit && edit.ready && !edit.editing ? edit.start : undefined;
  const parts: RecipeDraftEdit | null = draft && { draft, set: edit.set, update: edit.update, field: edit.field };
  // Each card's inputs, in the card, while the page is in Edit.
  const form = (part: ReactNode) => (parts ? <div className="card-edit-form">{part}</div> : undefined);
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="recipes.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft
          ? <RecordTitleInput label="Recipe Name" value={draft.name} onChange={(name) => edit.set("name", name)} {...edit.field("name", true)} />
          : r.name}
        titleAside={<>
        <RecipeKindSwitch recipe={r} canEdit={edit.canEdit && !edit.editing} onSwitched={onSwitched} onError={edit.setError} />
        {r.archivedAt && <span className="badge error"><T id="recipes.recipe-detail.archived">Archived</T></span>}
        <RecipeFlags recipe={r} />
      </>}>
        {/* The record header rule: Edit (Cancel and Save changes while
            editing), then Kitchen card and Archive (Restore once archived)
            under More. */}
        <RecordHeaderActions
          edit={edit.canEdit && <LayoutItem id="recipes.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
          more={[
          { id: "kitchen-card", text: "Kitchen Card", label: <T id="recipes.recipe-detail.kitchen-card">Kitchen Card</T>,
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
      <JumpLinks copyId="recipes.recipe-detail.jump-links"
        links={[jumpLinks.ingredients, jumpLinks.directions, jumpLinks.notes, jumpLinks.photos, jumpLinks.associated]} />
      <ErrorText message={edit.error} />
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
        columns={recipeColumns}>
      <Block id="at-a-glance" name="At a Glance" h={4}>
        <AtAGlance source="recipes" row={r as unknown as Record<string, unknown>}
          labels={{ category: <T id="recipes.glance.course">Course</T> }}
          values={{
            category: <CategoryBadge category={r.category} />,
            yield: r.yield ? <T id="recipes.recipe-detail.servings" values={{ Number: Number(r.yield.servings) }}>{"{Number} servings"}</T> : <T id="recipes.recipe-detail.not-set">Not set</T>,
            // Costs are full-time staff only: no tile without one.
            costPerServing: r.costHidden || !r.cost ? null
              : recipeNotCosted(r) ? <T id="recipes.ingredients-section.not-costed">Not costed</T>
              : r.cost.perServingCents === null ? <T id="recipes.ingredients-section.needs-a-yield">Needs a yield</T> : centsLabel(r.cost.perServingCents),
          }}
          sublines={{
            category: r.subcategory || undefined,
            yield: r.yield?.portionSize ? <T id="recipes.glance.portion" values={{ portion: r.yield.portionSize }}>{"{portion} each"}</T> : undefined,
            costPerServing: r.cost && !r.costHidden && !recipeNotCosted(r) && <T id="recipes.glance.batch" values={{ cost: centsLabel(r.cost.batchCents) }}>{"Batch {cost}"}</T>,
          }} />
      </Block>
      <Block id="dish" name="Dish" w={6} h={10}>
        <Section title={<T id="recipes.recipe-detail.dish">Dish</T>}>
          {(parts && form(<RecipeDishFields edit={parts} />)) ?? <>
          <small><T id="recipes.recipe-detail.description">Description</T></small>
          <p>{r.description || "—"}</p>
          {/* The subcategory and every other menu category. */}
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
          <small><T id="recipes.recipe-detail.portion-size">Portion Size</T></small>
          <p>{r.yield?.portionSize || "—"}</p>
          </>}
        </Section>
      </Block>
      <Block id="tags" name="Allergens and Dietary Tags" w={6} h={10}><TagsSection recipe={r} form={parts && form(<RecipeTagFields edit={parts} />)} /></Block>
      <Block id="ingredients" name="Ingredients" h={16}>
        <IngredientsSection recipe={r} onAdd={onAdd} form={parts && form(<RecipeIngredientFields edit={parts} recipe={r} showCost={!r.costHidden} />)} />
      </Block>
      <Block id="associated-items" name="Associated Items" h={18}>
        <JumpTarget id={sectionIds.associated}>
        <AssociatedItemsSection source="recipe" saved={associated.data} error={associated.error} draft={draft?.associated ?? null}
          onDraft={(change) => edit.update("associated", (rows) => rows && change(rows))} field={edit.field}
          empty={<T id="recipes.associated.empty">No associated items yet.</T>} onAdd={onAdd} />
        </JumpTarget>
      </Block>
      <Block id="method" name="Directions" h={12}>
        <DirectionsSection recipe={r} onAdd={onAdd} form={parts && form(<RecipeMethodFields edit={parts} />)} />
      </Block>
      <Block id="notes" name="Notes" h={8}>
        <NotesSection recipe={r} onAdd={onAdd} form={parts && form(<RecipeNoteFields edit={parts} />)} />
      </Block>
      <Block id="scale" name="Scale" h={12}>
      <ScaleSection key={`${r.updatedAt}:${requestedServings ?? ""}`} recipe={r} requestedServings={requestedServings} />
      </Block>
      <Block id="photos" name="Photos" h={8}><PhotosSection recipe={r} /></Block>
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
