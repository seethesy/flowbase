import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { email } from "../../../shared/schema-primitives";
import { T } from "../../app/copy";
import { openCardOf } from "../../app/open-card";
import { unfoldAround } from "./unfold-around";
import { refreshCards } from "../custom-card";
import { isStale } from "../stale-reload";
import { ApiRequestError } from "../../services/core";
import { Button } from "../ui/button";
import { discardChanges } from "./dialog";
import { UnsavedLeaveGuard, staleMessage } from "./record-edit";

// Page-wide Edit for a record page (the event page's Edit, for every record):
// one Edit in the header turns every stored field on every card into an input
// in place; Cancel and Save changes take its place while editing. Every card
// reads and writes one draft of the record; Save changes checks it and saves
// it in one press, and Cancel or leaving the page asks before dropping it.
//
//   const edit = usePageEdit({ record, canEdit, draftOf, checks, save, load, onSaved, what });
//   <PageHeader title={edit.draft ? <RecordTitleInput … /> : name} eyebrowAside={<EditingMark edit={edit} />}>
//     <RecordHeaderActions edit={edit.canEdit && <LayoutItem id="<page>.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>} … />
//   </PageHeader>
//   <ErrorText message={edit.error} />
//   <RecordEditing source="…" editor={edit.draft ? recordFieldEditor({ source, inputs }) : null}> …the page's grid… </RecordEditing>
//
// A card shows its inputs while `edit.editing` (no card has its own Edit, Save
// or Cancel), reads `edit.draft` and writes `edit.set(key, value)` or, for a
// list of rows, `edit.update(key, (rows) => next)`. Each input spreads
// `edit.field(key)` so Save changes can mark and scroll to it.

// What stops Save changes: the field (its input carries data-edit-field) and
// a message naming the card and field ("Contacts › Contact 2 email: …").
export type EditProblem = { field: string; message: string };
// One check of the draft. A page lists its checks in reading order, card by
// card; the first problem found stops the save.
export type EditCheck<D> = (draft: D) => EditProblem | null | undefined | false;

export function firstProblem<D>(draft: D, checks: readonly EditCheck<D>[]): EditProblem | null {
  for (const check of checks) {
    const problem = check(draft);
    if (problem) return problem;
  }
  return null;
}

// The first row of a contacts list that stops the save: a row with no name,
// or an email that isn't one. Each row's inputs carry `<list>.<row key>.name`
// and `.email` (edit.field), so the message names the card and row and the
// page scrolls to the input. Rows hidden from this role (null) aren't checked.
export function contactsProblem(
  rows: readonly { key: string; name: string; email?: string | null }[] | null,
  { list, card, row }: { list: string; card: string; row: string },
): EditProblem | null {
  for (const [index, contact] of (rows ?? []).entries()) {
    const where = `${card} › ${row} ${index + 1}`;
    if (!contact.name.trim()) return { field: `${list}.${contact.key}.name`, message: `${where}: the contact name is required.` };
    const checked = email.safeParse(contact.email ?? "");
    if (!checked.success)
      return { field: `${list}.${contact.key}.email`, message: `${where} email: ${checked.error.issues[0]?.message ?? "Enter a valid email address."}` };
  }
  return null;
}

// A save in several steps (the record, then a card with its own API) whose
// first step saved: the page stays in Edit on the saved version, with every
// typed value kept, and says what failed.
export class PartlySaved<R> extends Error {
  readonly saved: R;
  constructor(saved: R, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "PartlySaved";
    this.saved = saved;
  }
}

// The field a refused save names (`field` beside the API's error).
const refusedField = (cause: unknown): string | null => {
  const field = cause instanceof ApiRequestError ? (cause.body as { field?: unknown } | null)?.field : null;
  return typeof field === "string" ? field : null;
};

// The input for a field, found by its data-edit-field: its card unfolded, and
// opened on a phone, then scrolled to the middle of the screen and focused.
export function focusField(field: string, root: ParentNode = document) {
  const selector = `[data-edit-field="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(field) : field}"]`;
  const box = root.querySelector<HTMLElement>(selector);
  if (!box) return;
  const target = box.matches("input, textarea, select, button, [tabindex]")
    ? box
    : box.querySelector<HTMLElement>("input, textarea, select, button, [tabindex]") ?? box;
  const show = () => {
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  };
  const folded = unfoldAround(target);
  openCardOf(target);
  if (folded) requestAnimationFrame(show);
  else show();
}

export type PageEdit<D> = {
  // Whether this viewer may edit the record: no Edit button otherwise.
  canEdit: boolean;
  // The record Edit starts from has loaded; until then its button waits,
  // disabled, so no press is lost.
  ready: boolean;
  editing: boolean;
  // The page's draft while editing, else null.
  draft: D | null;
  // The draft differs from the version Edit started from.
  dirty: boolean;
  saving: boolean;
  // The page's message under the header: the first problem, a failed save,
  // or a save refused because the record changed.
  error: string;
  setError: (message: string) => void;
  // The field that stopped the last Save changes.
  problem: EditProblem | null;
  start: () => void;
  // Leaves Edit, asking first when anything changed: false when they stay.
  cancel: () => Promise<boolean>;
  // Save changes: true once saved.
  submit: () => Promise<boolean>;
  set: <K extends keyof D>(key: K, value: D[K]) => void;
  update: <K extends keyof D>(key: K, change: (current: D[K]) => D[K]) => void;
  setDraft: (change: (current: D | null) => D | null) => void;
  // Spread on a field's input: Save changes finds it by data-edit-field and
  // marks it invalid; `required` marks it for screen readers.
  field: (key: string, required?: boolean) => Pick<InputHTMLAttributes<HTMLElement>, "aria-invalid" | "aria-required"> & { "data-edit-field": string };
};

export function usePageEdit<R extends { id: string }, D>({
  record,
  canEdit = true,
  draftOf,
  checks = [],
  save,
  load,
  onSaved,
  what,
}: {
  record: R | undefined;
  canEdit?: boolean;
  // Every card's stored fields, from the record.
  draftOf: (record: R) => D;
  checks?: readonly EditCheck<D>[];
  // Saves the draft from the version Edit started from (its updatedAt is the
  // one a version-checked update sends). A page whose cards save through
  // more than one API does each in turn here and, when a later one fails,
  // throws PartlySaved with the saved record.
  save: (record: R, draft: D) => Promise<R>;
  load: (id: string) => Promise<R>;
  onSaved: (record: R) => void;
  // "client", "venue", "vendor".
  what: string;
}): PageEdit<D> & {
  // Fields of the record another control of the page saved while editing (its
  // status menu): they become the version Edit started from, and the boxes
  // whose value that changed show it. Everything else typed stays.
  adopt: (saved: Partial<R>) => void;
} {
  // The version Edit started from, and the draft made from it.
  const [base, setBase] = useState<R | null>(null);
  const [draft, setDraftState] = useState<D | null>(null);
  const [error, setError] = useState("");
  const [problem, setProblem] = useState<EditProblem | null>(null);
  const [saving, setSaving] = useState(false);
  // Bumped on each refused save, so the field is focused after it renders.
  const [focusTurn, setFocusTurn] = useState(0);
  // A different record (same page component) leaves Edit.
  const [draftFor, setDraftFor] = useState(record?.id);
  if (draftFor !== record?.id) {
    setDraftFor(record?.id);
    setBase(null);
    setDraftState(null);
    setError("");
    setProblem(null);
  }
  useEffect(() => {
    if (focusTurn && problem) focusField(problem.field);
  }, [focusTurn, problem]);
  const editing = draft !== null && base !== null;
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(draftOf(base));
  const leave = () => {
    setBase(null);
    setDraftState(null);
    setError("");
    setProblem(null);
  };
  const start = () => {
    if (!record || !canEdit) return;
    setError("");
    setProblem(null);
    setBase(record);
    setDraftState(draftOf(record));
  };
  const cancel = async () => {
    if (dirty && !(await discardChanges())) return false;
    leave();
    return true;
  };
  const submit = async () => {
    if (!base || !draft || saving) return false;
    const found = firstProblem(draft, checks);
    setProblem(found);
    if (found) {
      setError(found.message);
      setFocusTurn((turn) => turn + 1);
      return false;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(await save(base, draft));
      leave();
      void refreshCards();
      return true;
    } catch (cause) {
      if (cause instanceof PartlySaved) {
        // What saved is the new version; the rest stays typed, to try again.
        onSaved(cause.saved as R);
        setBase(cause.saved as R);
        setError(cause.message);
      } else if (!isStale(cause)) {
        // Nothing saved: every typed value stays, and the field the server
        // refused is marked.
        const field = refusedField(cause);
        if (field) {
          setProblem({ field, message: (cause as Error).message });
          setFocusTurn((turn) => turn + 1);
        }
        setError((cause as Error).message);
      } else {
        try {
          const current = await load(base.id);
          onSaved(current);
          setBase(current);
          setDraftState(draftOf(current));
          setError(staleMessage(what));
        } catch (reload) {
          setError((reload as Error).message);
        }
      }
      return false;
    } finally {
      setSaving(false);
    }
  };
  const adopt = (saved: Partial<R>) => {
    if (!base) return;
    const [before, after] = [draftOf(base), draftOf({ ...base, ...saved })];
    const changed = (Object.keys(after as object) as (keyof D)[]).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key]));
    setBase((current) => current && { ...current, ...saved });
    setDraftState((current) => current && { ...current, ...Object.fromEntries(changed.map((key) => [key, after[key]])) });
  };
  const setDraft = (change: (current: D | null) => D | null) => setDraftState(change);
  const update = <K extends keyof D>(key: K, change: (current: D[K]) => D[K]) =>
    setDraftState((current) => (current ? { ...current, [key]: change(current[key]) } : current));
  return {
    canEdit,
    ready: record !== undefined,
    editing,
    draft: editing ? draft : null,
    dirty,
    saving,
    error,
    setError,
    problem,
    start,
    cancel,
    submit,
    adopt,
    set: (key, value) => update(key, () => value),
    update,
    setDraft,
    field: (key, required = false) => ({
      "data-edit-field": key,
      ...(problem?.field === key && { "aria-invalid": true }),
      ...(required && { "aria-required": true }),
    }),
  };
}

// The keyboard's place as a page goes in and out of Edit, whose buttons replace
// each other: Edit moves it to the name box (or the first box of At a glance),
// Save changes and Cancel back to Edit. `ref` goes on the Edit button. Someone
// who has moved on to another control keeps their place.
export function useEditFocus(editing: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    const now = document.activeElement;
    if (now && now !== document.body && !now.closest(".page-heading, [role='alertdialog']")) return;
    const box = editing
      ? document.querySelector<HTMLElement>(".record-title-input, .at-a-glance[data-editing] :is(input, button, textarea)")
      : ref.current;
    box?.focus({ preventScroll: true });
  }, [editing]);
  return ref;
}

// The header's Edit, or Cancel and Save changes while editing, with the leave
// guard. A page puts it in RecordHeaderActions' `edit`, inside its own
// <LayoutItem id="<page key>.edit" name="Edit">, only when `edit.canEdit`.
// `save` is the page's own wording of its Save button.
export function PageEditActions({ edit, save = <T id="shared.record-edit.save-changes">Save Changes</T> }: {
  edit: Pick<PageEdit<unknown>, "editing" | "dirty" | "saving" | "start" | "cancel" | "submit"> & { ready?: boolean };
  save?: ReactNode;
}) {
  const start = useEditFocus(edit.editing);
  if (!edit.editing)
    return (
      <Button ref={start} shortcut="edit-record" disabled={edit.ready === false} onClick={edit.start}>
        <Pencil size={14} aria-hidden />
        <T id="shared.record-edit.edit">Edit</T>
      </Button>
    );
  return (
    <span className="page-actions">
      <UnsavedLeaveGuard dirty={edit.dirty} />
      <Button variant="outline" shortcut="cancel-editing" onClick={() => void edit.cancel()}>
        <T id="shared.record-edit.cancel">Cancel</T>
      </Button>
      <Button shortcut="save" disabled={edit.saving} onClick={() => void edit.submit()}>
        {save}
      </Button>
    </span>
  );
}

// After the page name in the header's eyebrow while editing ("Client · Editing").
// `alone`: the page name doesn't show (PageHeader's `labelled`), so the mark is
// the eyebrow.
export function EditingMark({ edit, alone = false }: { edit: Pick<PageEdit<unknown>, "editing">; alone?: boolean }) {
  if (!edit.editing) return null;
  return <span className="editing-mark">{alone ? <T id="shared.record-edit.editing-alone">Editing</T> : <T id="shared.record-edit.editing">{" · Editing"}</T>}</span>;
}

// "Notes, Menu and Staffing", with a comma before the last where it has an
// "and" of its own ("Timeline, and Content and Files").
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  const last = names[names.length - 1];
  return `${names.slice(0, -1).join(", ")}${last.includes(" and ") ? "," : ""} and ${last}`;
}

// The line under the header of a lead's, an event's and an Operations page while
// it is in Edit. `cards` are the page's cards that save by themselves.
export function EditingNote({ cards }: { cards: readonly string[] }) {
  const names = listNames(cards);
  return (
    <div className="page-edit-note" role="note">
      <Pencil size={14} aria-hidden />
      <p>
        <strong><T id="shared.page-edit-note.title">Editing.</T></strong>{" "}
        <T id="shared.page-edit-note.body">Every boxed field can be changed, and nothing is saved until Save Changes.</T>
        {cards.length > 0 && <>{" "}{cards.length === 1
          ? <T id="shared.page-edit-note.one-card" values={{ card: names }}>{"{card} saves on its own, as always."}</T>
          : <T id="shared.page-edit-note.cards" values={{ cards: names }}>{"{cards} save on their own, as always."}</T>}</>}
      </p>
    </div>
  );
}

// The page title as an input, for a record whose name is a stored field.
export function RecordTitleInput({
  label,
  value,
  onChange,
  maxLength = 200,
  placeholder,
  ...field
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  // What the record is called with no name of its own.
  placeholder?: string;
} & ReturnType<PageEdit<unknown>["field"]>) {
  return (
    <input className="record-title-input" aria-label={label} value={value} maxLength={maxLength} placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)} {...field} />
  );
}
