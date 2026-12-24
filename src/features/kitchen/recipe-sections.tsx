import type { ReactNode } from "react";
import type { Recipe } from "../../../shared/recipes";
import { T } from "../../app/copy";
import { Button, Section } from "../../components/shared";
import { JumpTarget, type JumpLink } from "../../components/shared/jump-links";
import { Attachments } from "../common/attachments";
import type { useResource } from "../../app/useResource";

// The sections a recipe page and a menu item page share, each a jump link's
// target: Notes and Photos (Associated items is the inventory section). An
// empty section keeps its heading with one empty line and, for those who may
// edit, its add action, so a jump link always lands somewhere.

// The loaded record a recipe or menu item page works on.
export type RecipeResource = ReturnType<typeof useResource<Recipe>>;

// Each section's jump target, in the pages' order.
export const sectionIds = {
  ingredients: "recipe-ingredients",
  directions: "recipe-directions",
  notes: "recipe-notes",
  photos: "recipe-photos",
  associated: "recipe-associated-items",
} as const;

export const jumpLinks = {
  ingredients: { id: sectionIds.ingredients, label: <T id="recipes.jump-links.ingredients">Ingredients</T> },
  directions: { id: sectionIds.directions, label: <T id="recipes.jump-links.directions">Directions</T> },
  notes: { id: sectionIds.notes, label: <T id="recipes.jump-links.notes">Notes</T> },
  photos: { id: sectionIds.photos, label: <T id="recipes.jump-links.photos">Photos</T> },
  associated: { id: sectionIds.associated, label: <T id="recipes.jump-links.associated-items">Associated Items</T> },
} satisfies Record<string, JumpLink>;

// An empty section's line and, when given, its add action.
export function EmptySection({ line, add, onAdd }: { line: ReactNode; add?: ReactNode; onAdd?: () => void }) {
  return <>
    <p className="muted">{line}</p>
    {onAdd && add && <Button type="button" variant="outline" onClick={onAdd}>{add}</Button>}
  </>;
}

// Notes: the finishing note and the BEO note, each labelled.
export function NotesSection({ recipe, form, onAdd }: { recipe: Recipe; form?: ReactNode; onAdd?: () => void }) {
  const notes: { key: string; label: ReactNode; text: string }[] = [];
  if (recipe.finishingNote) notes.push({ key: "finishing", label: <T id="recipes.notes.finishing-note">Finishing Note:</T>, text: recipe.finishingNote });
  if (recipe.beoNote) notes.push({ key: "beo", label: <T id="recipes.notes.beo-note">BEO Note:</T>, text: recipe.beoNote });
  return (
    <JumpTarget id={sectionIds.notes}>
      <Section title={<T id="recipes.notes.title">Notes</T>}>
        {form ?? (notes.length ? (
          <ul className="recipe-notes">
            {notes.map((note) => <li key={note.key} className={`recipe-note recipe-note--${note.key}`}><strong>{note.label}</strong> {note.text}</li>)}
          </ul>
        ) : (
          <EmptySection line={<T id="recipes.notes.empty">No notes yet.</T>}
            add={<T id="recipes.notes.add">Add a Note</T>} onAdd={onAdd} />
        ))}
      </Section>
    </JumpTarget>
  );
}

// Photos: the record's photos, uploaded in the card ("No photos yet." when
// there are none).
export function PhotosSection({ recipe }: { recipe: Recipe }) {
  return (
    <JumpTarget id={sectionIds.photos}>
      <Attachments recordType="recipe" recordId={recipe.id} title="Photos"
        empty={<T id="recipes.photos.empty">No photos yet.</T>} />
    </JumpTarget>
  );
}
