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
import { recipePage } from "../../../shared/page-layout-defaults";
import { recipeNotCosted, type Recipe } from "../../../shared/recipes";
import { recipesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { useOpenFor } from "../../app/useOpenFor";
import { openCardOf } from "../../app/open-card";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { ConfirmationDialog, Section, ErrorText } from "../../components/shared";
import { centsLabel } from "../inventory/inventory-labels";
import { Plural, T } from "../../app/copy";
import { DishSummary } from "./dish-summary";
import { IngredientsSection } from "./recipe-ingredients";
import { RecipeFlags } from "./recipe-list";
import {
  recipeChecks, recipeDraftOf, recipeInputOf, RecipeDishFields, RecipeIngredientFields, RecipeMethodFields, RecipeNoteFields, RecipeTagFields,
  type RecipeDraft, type RecipeDraftEdit,
} from "./recipe-form";
import { RecipeKindSwitch } from "./recipe-kind-switch";
import { blockElement, EmptySection, NotesSection, useCardInAddress, type RecipeResource } from "./recipe-sections";
import { MenuItemPage } from "./menu-item-detail";
import "../inventory/inventory.css";
import {
  associatedChanged, associatedInputOf, associatedProblem, associatedRowsOf, AssociatedItemsSection,
  type AssociatedItemView, type AssociatedRow,
} from "../inventory/associated-items-section";
import { associatedItemsApi } from "../../services/associated-items";

// A recipe's page in the recipe book: one record per dish. Under the header is
// its summary card (dish-summary.tsx: photos, description, categories, facts,
// allergens and dietary tags), then Ingredients with the Servings control
// (recipe-ingredients.tsx) beside Directions and Notes, then Associated Items.
// The API works costs out from the ingredients on every read; allergens and tags
// are set on the dish. The list is in recipe-list.tsx and the form in
// recipe-form.tsx. A menu item's page (same address) is menu-item-detail.tsx.

// The record the page's Edit starts from: the recipe with its associated items
// (null when they couldn't load), and the draft of both.
type RecipeRecord = Recipe & { associated: AssociatedItemView[] | null };
type RecipePageDraft = RecipeDraft & { associated: AssociatedRow[] | null };
const { heights } = recipePage;

// The facts of the summary card, in the Admin's order (Yield, Portion Size,
// Pieces Per Guest and Cost Per Serving unless they chose others).
function RecipeFacts({ recipe }: { recipe: Recipe }) {
  const none = <T id="recipes.recipe-detail.not-set">Not set</T>;
  const { cost } = recipe;
  return (
    <AtAGlance source="recipes" row={recipe as unknown as Record<string, unknown>}
      values={{
        yield: recipe.yield ? <Plural id="recipes.recipe-detail.servings" count={Number(recipe.yield.servings)} values={{ Number: Number(recipe.yield.servings) }} one="{Number} serving" other="{Number} servings" /> : none,
        portionSize: recipe.yield?.portionSize || none,
        piecesPerGuest: recipe.piecesPerGuest ?? none,
        // Costs are full-time staff only: no fact without one.
        costPerServing: recipe.costHidden || !cost ? null
          : recipeNotCosted(recipe) ? <T id="recipes.ingredients-section.not-costed">Not costed</T>
          : cost.perServingCents === null ? <T id="recipes.ingredients-section.needs-a-yield">Needs a yield</T> : centsLabel(cost.perServingCents),
      }}
      sublines={{
        costPerServing: cost && !recipeNotCosted(recipe) && <T id="recipes.glance.batch" values={{ cost: centsLabel(cost.batchCents) }}>{"Batch {cost}"}</T>,
      }} />
  );
}

// Directions: the numbered steps.
function DirectionsSection({ recipe, form, onAdd }: { recipe: Recipe; form?: ReactNode; onAdd?: () => void }) {
  return (
    <Section title={<T id="recipes.recipe-detail.directions">Directions</T>}>
      {form ?? (recipe.steps.length ? (
        <ol className="recipe-steps">
          {recipe.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
      ) : (
        <EmptySection line={<T id="recipes.recipe-detail.no-directions-yet">No directions yet.</T>}
          add={<T id="recipes.recipe-detail.add-directions">Add Directions</T>} onAdd={onAdd} />
      ))}
    </Section>
  );
}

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
  if (!recipe.data) return <RecordPlaceholder pageKey="recipes.detail" columns={recipePage.columns} />;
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
      const card = blockElement("ingredients");
      openCardOf(card);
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
  // One Edit for the page (as on the client page): the summary card's text,
  // Ingredients, Directions, Notes and Associated items at once. The recipe
  // saves first, then the associated items; calculated costs stay as they are.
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
  useCardInAddress();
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
      <PageHeader pageKey="recipes.detail" labelled eyebrowAside={edit.editing && <EditingMark edit={edit} alone />}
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
      <PageGrid pageKey="recipes.detail" columns={recipePage.columns}>
      <Block id="at-a-glance" name="Summary" h={heights["at-a-glance"]}>
        <DishSummary recipe={r} facts={<RecipeFacts recipe={r} />}
          form={parts && form(<><RecipeDishFields edit={parts} /><RecipeTagFields edit={parts} /></>)} />
      </Block>
      <Block id="ingredients" name="Ingredients" h={heights.ingredients}>
        <IngredientsSection key={requestedServings} recipe={r} onAdd={onAdd} askedServings={requestedServings}
          form={parts && form(<RecipeIngredientFields edit={parts} recipe={r} showCost={!r.costHidden} />)} />
      </Block>
      <Block id="method" name="Directions" h={heights.method}>
        <DirectionsSection recipe={r} onAdd={onAdd} form={parts && form(<RecipeMethodFields edit={parts} />)} />
      </Block>
      <Block id="notes" name="Notes" h={heights.notes}>
        <NotesSection recipe={r} onAdd={onAdd} form={parts && form(<RecipeNoteFields edit={parts} />)} />
      </Block>
      <Block id="associated-items" name="Associated Items" h={heights["associated-items"]}>
        <AssociatedItemsSection source="recipe" saved={associated.data} error={associated.error} draft={draft?.associated ?? null}
          onDraft={(change) => edit.update("associated", (rows) => rows && change(rows))} field={edit.field}
          empty={<T id="recipes.associated.empty">No associated items yet.</T>} onAdd={onAdd} />
      </Block>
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
