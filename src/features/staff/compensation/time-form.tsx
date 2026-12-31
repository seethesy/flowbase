import { useState } from "react";
import { Trash2 } from "lucide-react";
import { lineProblems } from "../../../../shared/event-hours";
import { rateOnDay, type HoursEvent, type HoursInput, type HoursPosition, type PositionRate } from "../../../../shared/work-hours";
import { T } from "../../../app/copy";
import { Button, confirmDialog, FormDrawer } from "../../../components/shared";
import { TimeFields, toLine, type TimeDraft } from "./time-fields";

// Why a line of time can't be saved, or null.
export function draftProblem(draft: TimeDraft): string | null {
  if (!draft.date) return "Choose a date.";
  return lineProblems([toLine(draft)])[0]?.message ?? null;
}
export const toInput = (draft: TimeDraft): HoursInput =>
  ({ date: draft.date, start: draft.start, end: draft.end, positionId: draft.positionId ?? "", eventId: draft.eventId });

// Adding or changing one row of time, away from the table: its pencil, a phone's
// Add Time and an approver's Edit.
export function TimeForm({ title, saveLabel, start, note, onSave, onDelete, onClose, ...fields }: {
  title: React.ReactNode;
  saveLabel: React.ReactNode;
  start: TimeDraft;
  note?: React.ReactNode;
  positions: readonly HoursPosition[];
  position?: string;
  dates?: { from: string | null; to: string | null };
  events?: readonly HoursEvent[];
  eventTitle?: string | null;
  rates?: readonly PositionRate[];
  onSave: (input: HoursInput) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState("");
  const { rates, ...line } = fields;
  const attempt = async (work: () => Promise<unknown>) => {
    setError("");
    try { return await work(); } catch (e) { setError((e as Error).message); return undefined; }
  };
  const save = () => {
    const problem = draftProblem(draft);
    if (problem) return setError(problem);
    return attempt(() => onSave(toInput(draft)));
  };
  const remove = async () => {
    const sure = await confirmDialog({
      title: <T id="compensation.delete-time.title">Delete this time?</T>,
      confirmLabel: <T id="compensation.delete-time.confirm">Delete</T>,
      tone: "danger",
    });
    if (sure && onDelete) await attempt(onDelete);
  };
  return <FormDrawer onClose={onClose} onSubmit={save} error={error} title={title} description={note} saveLabel={saveLabel}
    cancelLabel={<T id="compensation.cancel">Cancel</T>} className="pay-form"
    footerNote={onDelete && <Button type="button" variant="destructive-outline" onClick={() => void remove()}>
      <Trash2 size={16} aria-hidden="true" /><T id="compensation.delete-time">Delete</T>
    </Button>}>
    <TimeFields name="Time" value={draft} onChange={(change) => { setError(""); setDraft((current) => ({ ...current, ...change })); }}
      rate={rates && rateOnDay(rates, draft.positionId, draft.date)} {...line} />
  </FormDrawer>;
}
