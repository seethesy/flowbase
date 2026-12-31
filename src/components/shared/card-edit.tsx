import { useEffect, useRef, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { T } from "../../app/copy";
import { Button } from "../ui/button";
import type { PageEdit } from "./page-edit";
import { UnsavedLeaveGuard } from "./record-edit";
import { showToast } from "./toast";

// Card-level Edit for a record page whose cards are changed one at a time (a
// person's profile): each card the viewer may change has a pencil in its
// heading, which turns that card alone into a form with Cancel and Save. Each
// card has its own usePageEdit, with a draft of only its fields:
//
//   const contact = usePageEdit({ record, canEdit, draftOf: contactDraftOf, … });
//   const work = usePageEdit({ … });
//   <Section title={…} editing={contact.editing} action={contact.canEdit &&
//     <LayoutItem id="staff.contact.edit" name="Edit"><CardEditActions edit={contact} all={[contact, work]} name="Edit Contact" saved={<T …>Contact saved</T>} /></LayoutItem>}>

type CardEdit = Pick<PageEdit<unknown>, "editing" | "ready" | "dirty" | "saving" | "start" | "cancel" | "submit">;

// Starts a card's Edit. Only one card is in Edit at a time: one that is
// already open closes first, asking when it has unsaved changes; staying in it
// leaves this card as it is.
export async function startCardEdit(edit: CardEdit, all: readonly CardEdit[]): Promise<void> {
  for (const other of all) if (other !== edit && other.editing && !(await other.cancel())) return;
  edit.start();
}

const FIRST_CONTROL = "input:not([type='hidden']):not([readonly]):not(:disabled), textarea:not([readonly]), [role='combobox']";

export function CardEditActions({ edit, all, name, saved, save = <T id="shared.record-edit.save">Save</T> }: {
  edit: CardEdit;
  // Every card of the page with its own Edit, this one too.
  all: readonly CardEdit[];
  // The pencil's name: "Edit Contact".
  name: string;
  // The toast's words once saved.
  saved: ReactNode;
  // The Save button's own wording, where saving does something else.
  save?: ReactNode;
}) {
  // The pencil and the form's buttons replace each other, so the keyboard's
  // place moves with them: to the card's first box, and back to its pencil
  // unless the person is already somewhere else.
  const pencil = useRef<HTMLButtonElement>(null);
  const buttons = useRef<HTMLSpanElement>(null);
  const was = useRef(edit.editing);
  useEffect(() => {
    if (was.current === edit.editing) return;
    was.current = edit.editing;
    if (edit.editing) buttons.current?.closest("section")?.querySelector<HTMLElement>(`:scope > :not(:first-child) :is(${FIRST_CONTROL})`)?.focus({ preventScroll: true });
    else if (!document.activeElement || document.activeElement === document.body) pencil.current?.focus({ preventScroll: true });
  }, [edit.editing]);
  if (!edit.editing)
    return (
      <Button ref={pencil} variant="ghost" size="icon" className="card-edit-pencil" aria-label={name} title={name}
        disabled={!edit.ready} onClick={() => void startCardEdit(edit, all)}>
        <Pencil size={16} aria-hidden="true" />
      </Button>
    );
  return (
    <span className="page-actions" ref={buttons}>
      <UnsavedLeaveGuard dirty={edit.dirty} />
      <Button variant="outline" shortcut="cancel-editing" disabled={edit.saving} onClick={() => void edit.cancel()}>
        <T id="shared.record-edit.cancel">Cancel</T>
      </Button>
      <Button shortcut="save" disabled={edit.saving} onClick={() => void edit.submit().then((ok) => { if (ok) showToast({ check: true, lead: saved }); })}>
        {save}
      </Button>
    </span>
  );
}
