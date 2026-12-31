import { useState, type ReactNode } from "react";
import { recipeKinds, recipeKindLabels, type Recipe, type RecipeKind } from "../../../shared/recipes";
import { switchLosses, type SwitchLoss } from "../../../shared/recipe-switch";
import { Plural, T, joined } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { ConfirmationDialog } from "../../components/shared";
import { isStale } from "../../components/stale-reload";
import { Dropdown } from "../../components/ui/Dropdown";
import { recipesApi } from "../../services/core";
import { kindPillClass, RecipeKindName, RecipeKindPill } from "./recipe-kind";

// The type beside a recipe's or menu item's name. For people who may edit
// recipes it is a menu with both types; picking the other one asks first when
// something would be deleted, and names it. While the page is in Edit it is the
// plain pill, so a switch never drops what was just typed.

function LossText({ loss }: { loss: SwitchLoss }) {
  switch (loss.kind) {
    case "ingredients": return <Plural id="recipes.switch.ingredients" count={loss.count} one="{count} ingredient" other="{count} ingredients" />;
    case "directions": return <Plural id="recipes.switch.directions" count={loss.count} one="{count} direction" other="{count} directions" />;
    case "yield": return <T id="recipes.switch.yield">the yield</T>;
    case "stock": return <T id="recipes.switch.stock" values={{ name: loss.name }}>{"the link to {name} in Inventory"}</T>;
    case "cost": return <T id="recipes.switch.cost">the cost typed for it</T>;
    case "hidden-cost": return <T id="recipes.switch.hidden-cost">any cost typed for it, which your role can't see</T>;
  }
}

// "8 ingredients, 5 directions and the yield".
function Losses({ losses }: { losses: SwitchLoss[] }) {
  const parts = losses.map((loss) => <LossText key={loss.kind} loss={loss} />);
  if (parts.length < 2) return <>{parts}</>;
  return <T id="recipes.switch.and" values={{ first: joined(parts.slice(0, -1), ", "), last: parts.at(-1) }}>{"{first} and {last}"}</T>;
}

export function RecipeKindSwitch({ recipe, canEdit, onSwitched, onError }: {
  recipe: Recipe;
  // The viewer may edit recipes and the page isn't in Edit.
  canEdit: boolean;
  onSwitched: (recipe: Recipe) => void;
  onError: (message: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!canEdit) return <RecipeKindPill kind={recipe.kind} />;
  const to: RecipeKind = recipe.kind === "recipe" ? "menu_item" : "recipe";
  const losses = switchLosses(recipe);
  const switchKind = async () => {
    try {
      const next = await recipesApi.switchKind(recipe.id, { kind: to, updatedAt: recipe.updatedAt });
      onSwitched(next);
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
    } catch (cause) {
      // Someone changed it since: the page loads what it is now, so the next
      // warning names that.
      if (isStale(cause)) void queryClient.invalidateQueries({ queryKey: ["recipes", recipe.id] });
      throw cause;
    }
  };
  const pick = (kind: string) => {
    if (kind !== to) return;
    onError("");
    if (losses.length) return setAsking(true);
    void switchKind().catch((cause: Error) => onError(cause.message));
  };
  const leavesBook = recipe.kind === "recipe" && recipe.active && !recipe.archivedAt;
  const lines: ReactNode[] = recipe.kind === "recipe" ? [
    <T id="recipes.switch.deletes" values={{ name: recipe.name, losses: <Losses losses={losses} /> }}>{"This deletes {losses} of {name}. Everything else stays."}</T>,
    leavesBook && <T id="recipes.switch.leaves-book">It leaves the Client Recipe Book, which lists recipes only.</T>,
    <T id="recipes.switch.import">Importing recipes won't update it either: a file with this name can add it again as a recipe.</T>,
  ] : [
    <T id="recipes.switch.drops" values={{ name: recipe.name, losses: <Losses losses={losses} /> }}>{"A recipe's cost comes from its ingredients, so this removes {losses} from {name}. Everything else stays."}</T>,
  ];
  return <>
    <Dropdown variant="pill" className="recipe-kind-switch" aria-label="Type" value={recipe.kind} pill={(kind) => kindPillClass(kind as RecipeKind)}
      options={recipeKinds.map((kind) => ({ value: kind, text: recipeKindLabels[kind], label: <RecipeKindName kind={kind} /> }))}
      onValueChange={pick} />
    {asking && <ConfirmationDialog
      open
      onClose={() => setAsking(false)}
      title={to === "menu_item"
        ? <T id="recipes.switch.to-menu-item">Switch to a menu item?</T>
        : <T id="recipes.switch.to-recipe">Switch to a recipe?</T>}
      confirmLabel={<T id="recipes.switch.confirm">Delete and Switch</T>}
      onConfirm={async () => {
        await switchKind();
        setAsking(false);
      }}
    >
      {joined(lines, " ")}
    </ConfirmationDialog>}
  </>;
}
