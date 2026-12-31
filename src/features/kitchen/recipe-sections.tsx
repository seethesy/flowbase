import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import type { Recipe } from "../../../shared/recipes";
import { T } from "../../app/copy";
import { useLanding } from "../../app/open-card";
import { Button, Section } from "../../components/shared";
import type { useResource } from "../../app/useResource";
import "./recipe-sections.css";

// What a recipe page and a menu item page share besides their summary card:
// the Notes card, an empty card's look, and going to the card the address
// names. An empty card keeps its heading with one line and, for those who may
// edit, its add action.

// The loaded record a recipe or menu item page works on.
export type RecipeResource = ReturnType<typeof useResource<Recipe>>;

export const blockElement = (id: string) => document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`);

// A card by another name an address may end in (/recipes/<id>?servings=120#scale):
// the servings an event links to are in Ingredients. A card's own id lands by
// itself, on every page (useHashLanding).
const addressed: Record<string, string> = { scale: "ingredients", directions: "method", photos: "at-a-glance" };

export function useCardInAddress() {
  const { hash } = useLocation();
  const id = addressed[hash.slice(1)];
  useLanding(id ? hash : null, true, () => (id ? blockElement(id) : null));
}

// An empty section's line and, when given, its add action.
export function EmptySection({ line, add, onAdd }: { line: ReactNode; add?: ReactNode; onAdd?: () => void }) {
  return <>
    <p className="muted">{line}</p>
    {onAdd && add && <div className="inline-row empty-section-action"><Button type="button" variant="outline" onClick={onAdd}>{add}</Button></div>}
  </>;
}

// Notes: the finishing note and the BEO note, each under its name.
export function NotesSection({ recipe, form, onAdd }: { recipe: Recipe; form?: ReactNode; onAdd?: () => void }) {
  const notes: { key: string; label: ReactNode; text: string }[] = [];
  if (recipe.finishingNote) notes.push({ key: "finishing", label: <T id="recipes.notes.finishing-note">Finishing Note</T>, text: recipe.finishingNote });
  if (recipe.beoNote) notes.push({ key: "beo", label: <T id="recipes.notes.beo-note">BEO Note</T>, text: recipe.beoNote });
  return (
    <Section title={<T id="recipes.notes.title">Notes</T>}>
      {form ?? (notes.length ? (
        <div className="recipe-notes">
          {notes.map((note) => (
            <div key={note.key} className={`recipe-note recipe-note--${note.key}`}>
              <h3>{note.label}</h3>
              <p>{note.text}</p>
            </div>
          ))}
        </div>
      ) : (
        <EmptySection line={<T id="recipes.notes.empty">No notes yet.</T>}
          add={<T id="recipes.notes.add">Add a Note</T>} onAdd={onAdd} />
      ))}
    </Section>
  );
}
