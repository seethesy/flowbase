import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import { clsx } from "clsx";
import { Pencil } from "lucide-react";
import { useUnsavedEdits } from "../../app/unsavedEdits";
import { T } from "../../app/copy";
import { refreshCards } from "../custom-card";
import { isStale } from "../stale-reload";
import { Button } from "../ui/button";
import { confirmDialog, discardChanges } from "./dialog";

// In-place editing of a record page. The page's Edit
// button turns every stored field it shows into an input where the value was,
// in the same card and under the same label; one Save / Cancel in the heading
// saves or drops them all. Calculated values have no input and stay as text,
// marked read-only. Page-wide Edit (one Edit in the header, Save changes) is
// usePageEdit in ./page-edit.tsx; useRecordEdit and CardEditActions below are
// the card-by-card Edit of the record pages not moved to it yet.

// Said when a save is refused because the record changed elsewhere.
export const staleMessage = (what: string) =>
  `This ${what} changed since you opened it, so your changes weren't saved. The page now shows the current version: make your changes again and save.`;

// One labeled value in an .info-grid. With `editing` and an `input`, the input
// takes the value's place under the label; with `editing` and no input, the
// value is calculated (or edited elsewhere) and shows as read-only.
export function InfoItem({
  label,
  editing = false,
  input,
  wide = false,
  required = false,
  children,
}: {
  label: ReactNode;
  editing?: boolean;
  input?: ReactNode;
  // Spans the grid's full width (long text).
  wide?: boolean;
  // Marks the label of a field Save changes needs (with its input only).
  required?: boolean;
  children: ReactNode;
}) {
  if (editing && input !== undefined)
    return (
      <label className={clsx("info-item info-item--editing", wide && "info-item--wide")}>
        <small className={clsx("field-label", required && "is-required")}>{label}</small>
        {input}
      </label>
    );
  return (
    <div className={clsx(editing && "info-item info-item--readonly", wide && "info-item--wide") || undefined} data-readonly={editing || undefined}>
      {/* labels read as labels, values as values. */}
      <small className="field-label">{label}</small>
      <strong className="field-value">{children}</strong>
    </div>
  );
}

// What a screen with unsaved edits says before the person leaves it. `save`
// saves them instead of asking, and answers whether nothing is left unsaved.
type LeaveGuard = { message?: ReactNode; save?: () => Promise<boolean> };
// Every screen with unsaved edits. The router asks only the guard mounted last,
// so that one answers for them all (an open note beside a page in Edit mode).
const unsavedScreens = new Map<string, { current: LeaveGuard }>();

// Edits that save by themselves are saved first; what is left is asked about
// once, in the app's dialog.
async function mayLeave(): Promise<boolean> {
  const left: LeaveGuard[] = [];
  for (const { current: guard } of [...unsavedScreens.values()]) if (!(await guard.save?.())) left.push(guard);
  if (!left.length) return true;
  return left.every((guard) => guard.message) ? leaveUnsaved(left[0].message) : discardChanges();
}
export const leaveUnsaved = (message: ReactNode) =>
  confirmDialog({
    title: message,
    confirmLabel: <T id="shared.discard-changes.leave">Leave</T>,
    cancelLabel: <T id="shared.discard-changes.stay">Stay</T>,
    tone: "danger",
  });

// While a page has unsaved edits: leaving it in the app saves them (`save`) or
// asks first, and closing or reloading the tab asks. Mount it only on a screen
// being edited (useBlocker needs the app's data router), and keep it mounted
// until the edit ends, so a move it held back can go on.
export function UnsavedLeaveGuard({ dirty, message, save }: { dirty: boolean } & LeaveGuard) {
  // A new app version waits for these to be saved.
  useUnsavedEdits(dirty);
  const id = useId();
  const guard = useRef<LeaveGuard>({ message, save });
  guard.current = { message, save };
  useEffect(() => {
    if (!dirty) return;
    unsavedScreens.set(id, guard);
    return () => {
      unsavedScreens.delete(id);
    };
  }, [dirty, id]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      unsavedScreens.size > 0 && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  );
  // One question per blocked move.
  const asking = useRef(false);
  useEffect(() => {
    if (blocker.state !== "blocked" || asking.current) return;
    asking.current = true;
    void mayLeave().then((ok) => {
      asking.current = false;
      if (ok) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker]);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);
  return null;
}

// A record page's Edit mode state (as on the event and lead pages): a draft made from the record, one Save through the record's own
// update API, and stale-save handling: a save refused because the
// record changed starts again from the current version, saying so. After a
// save, the page's "This record" cards reload.
export function useRecordEdit<R extends { id: string }, D>({
  record,
  draftOf,
  save,
  load,
  onSaved,
  what,
}: {
  record: R | undefined;
  draftOf: (record: R) => D;
  save: (record: R, draft: D) => Promise<R>;
  load: (id: string) => Promise<R>;
  onSaved: (record: R) => void;
  // "client", "venue", "vendor", "item", "staff member".
  what: string;
}) {
  const [draft, setDraft] = useState<D | null>(null);
  // Card edit: the card whose own Edit started editing; null when
  // the page's Edit did.
  const [card, setCard] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // A different record (same page component) leaves Edit mode.
  const [draftFor, setDraftFor] = useState(record?.id);
  if (draftFor !== record?.id) {
    setDraftFor(record?.id);
    setDraft(null);
    setError("");
  }
  const editing = draft !== null;
  const dirty = editing && record !== undefined && JSON.stringify(draft) !== JSON.stringify(draftOf(record));
  const set = <K extends keyof D>(key: K, value: D[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const start = (which?: string) => {
    if (!record) return;
    setError("");
    setCard(typeof which === "string" ? which : null);
    setDraft(draftOf(record));
  };
  const cancel = async () => {
    if (dirty && !(await discardChanges())) return;
    setDraft(null);
    setError("");
  };
  const submit = async (check?: (draft: D) => string | null) => {
    if (!record || !draft) return;
    const problem = check?.(draft);
    if (problem) return setError(problem);
    setSaving(true);
    setError("");
    try {
      onSaved(await save(record, draft));
      setDraft(null);
      void refreshCards();
    } catch (cause) {
      if (!isStale(cause)) return setError((cause as Error).message);
      try {
        const current = await load(record.id);
        onSaved(current);
        setDraft(draftOf(current));
        setError(staleMessage(what));
      } catch (reload) {
        setError((reload as Error).message);
      }
    } finally {
      setSaving(false);
    }
  };
  // Is this card a form now? With card edit only the card whose Edit was
  // pressed is.
  const editingCard = (which: string) => editing && card === which;
  return { draft, setDraft, editing, card, editingCard, dirty, set, start, cancel, submit, error, setError, saving };
}

// Card edit (as on the Event page): a fact card's own
// Edit turns only that card into a form, with Cancel and Save in its heading.
// While one card is editing, the other cards hide their Edit.
export function CardEditActions({
  edit,
  card,
  onSave,
  onEdit,
}: {
  edit: { editing: boolean; card: string | null; dirty: boolean; saving: boolean; start: (card?: string) => void; cancel: () => void | Promise<void> };
  card: string;
  onSave: () => void;
  onEdit?: () => void;
}) {
  if (edit.editing && edit.card !== card) return null;
  return recordEditActions({
    editing: edit.editing,
    dirty: edit.dirty,
    saving: edit.saving,
    onEdit: () => { onEdit?.(); edit.start(card); },
    onSave,
    onCancel: () => void edit.cancel(),
  });
}

// The heading's Edit, or Save and Cancel while editing, with the leave guard.
export function RecordEditActions(props: Parameters<typeof recordEditActions>[0]) {
  return recordEditActions(props);
}
// Pure action nodes, also used by the page header to arrange each button.
export function recordEditActions({
  editing,
  dirty,
  saving,
  onEdit,
  onSave,
  onCancel,
}: {
  editing: boolean;
  dirty: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  if (!editing)
    return (
      <Button variant="outline" onClick={onEdit}>
        <Pencil size={14} />
        <T id="shared.record-edit.edit">Edit</T>
      </Button>
    );
  return (
    <>
      <UnsavedLeaveGuard dirty={dirty} />
      <Button variant="outline" onClick={onCancel}>
        <T id="shared.record-edit.cancel">Cancel</T>
      </Button>
      <Button disabled={saving} onClick={onSave}>
        <T id="shared.record-edit.save">Save</T>
      </Button>
    </>
  );
}
