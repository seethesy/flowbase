import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { sheetEventSchema, type SheetBookings, type SheetEvent, type StaffingSheet as Sheet } from "../../../shared/schedule";
import { formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { optimistic } from "../../app/optimistic";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { showSaved } from "../../app/saved-value";
import { confirmDialog, discardChanges } from "../../components/shared";
import { isStale } from "../../components/stale-reload";
import { Button } from "../../components/ui/button";
import { ApiRequestError } from "../../services/core";
import { deletionsApi } from "../../services/deletions";
import { scheduleApi } from "../../services/schedule";
import { draftCreate, draftUpdate, isChanged, newDraft, openDraft, rebaseDraft, type RowDraft, type RowError } from "./sheet-draft";
import type { SheetRowFolds } from "./sheet-row-folds";

// Selecting and editing rows on the staffing sheet. A click on a row selects
// it; Edit opens the selected rows, and nothing is saved until Save Changes,
// which saves each row whole. A row that can't be saved stays open with its
// message while the others close.

const sheetKey = ["schedule", "sheet"];

// Which box takes the keyboard next: a row's name (`select`: with its text
// selected), a role, or the row itself.
export type SheetFocus = { eventId: string; at: "title" | "new-title" | "row"; roleId?: string } | null;
// What the last save did: every row, or which were saved and which weren't.
export type SheetNotice = { saved: string[]; failed: string[] } | null;

export type SheetEditing = ReturnType<typeof useSheetEditing>;

export function useSheetEditing(folds: SheetRowFolds) {
  const { can } = usePermissions();
  const canEdit = can("events.write");
  const newTitle = useCopy("staffing-sheet.new-event", "New Event");
  const titleMissing = useCopy("staffing-sheet.error.title", "Name the event.");
  const staleText = useCopy("staffing-sheet.error.changed",
    "Someone else changed this event while you were editing it, so it wasn't saved. Their changes are in the row now, with yours kept. Check it, then save again.");
  const [selected, setSelected] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<RowDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<SheetNotice>(null);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState<SheetFocus>(null);
  // The rows the sheet lists now, in order: a Shift-click selects between two of them.
  const rows = useRef<SheetEvent[]>([]);
  const anchor = useRef<string | null>(null);
  const { set: setFolds } = folds;

  // A row the filters no longer list is no longer selected.
  const list = useCallback((events: SheetEvent[]) => {
    rows.current = events;
    setSelected((current) => {
      const kept = current.filter((id) => events.some((event) => event.id === id));
      return kept.length === current.length ? current : kept;
    });
  }, []);

  const clear = () => {
    setSelected([]);
    anchor.current = null;
  };
  const toggle = (id: string, range: boolean) => {
    if (!canEdit || drafts.length) return;
    setNotice(null);
    const from = rows.current.findIndex((event) => event.id === anchor.current);
    const to = rows.current.findIndex((event) => event.id === id);
    if (range && from >= 0 && to >= 0) {
      setSelected(rows.current.slice(Math.min(from, to), Math.max(from, to) + 1).map((event) => event.id));
      return;
    }
    anchor.current = id;
    setSelected((current) => (current.includes(id) ? current.filter((each) => each !== id) : [...current, id]));
  };

  const open = (next: RowDraft[], at: "title" | "new-title") => {
    if (!next.length) return;
    setNotice(null);
    setError("");
    setFolds(next.filter((row) => !row.isNew).map((row) => row.base.id), false);
    setDrafts(next);
    setFocus({ eventId: next[0].base.id, at });
  };
  const edit = () => open(rows.current.filter((event) => selected.includes(event.id)).map(openDraft), "title");
  const addEvent = () => open([newDraft(newTitle, utcToBusinessTime(new Date()).date)], "new-title");
  const change = (id: string, next: (event: SheetEvent) => SheetEvent) =>
    setDrafts((current) => current.map((row) => (row.base.id === id ? { ...row, draft: next(row.draft) } : row)));

  const dirty = drafts.some(isChanged);
  const reset = () => {
    setDrafts([]);
    clear();
    setError("");
  };
  // Drops what was typed, asking first when there is any. False when the
  // person keeps editing.
  const cancel = async () => {
    if (saving || (dirty && !(await discardChanges()))) return false;
    const [first] = drafts;
    reset();
    if (first && !first.isNew) setFocus({ eventId: first.base.id, at: "row" });
    return true;
  };

  const refusal = (row: RowDraft, cause: unknown): RowDraft => {
    const body = cause instanceof ApiRequestError ? (cause.body as { row?: unknown; roleId?: string } | null) : null;
    const latest = isStale(cause) ? sheetEventSchema.safeParse(body?.row) : null;
    if (latest?.success) {
      const { row: rebased, theirs } = rebaseDraft(row, latest.data);
      return { ...rebased, error: { message: staleText, theirs } };
    }
    const message: RowError = { message: (cause as Error).message, ...(body?.roleId && { roleId: body.roleId }) };
    return { ...row, error: message };
  };
  // One row's save: its event's id once it is saved, or the row with what went wrong.
  const saveRow = async (row: RowDraft): Promise<{ id: string } | { left: RowDraft }> => {
    if (!row.draft.title.trim()) return { left: { ...row, error: { message: titleMissing, field: "title" } } };
    try {
      const update = row.isNew ? null : draftUpdate(row);
      if (!row.isNew && !update) return { id: row.base.id };
      const saved = await (update ? scheduleApi.updateEvent(row.base.id, update) : scheduleApi.addEvent(draftCreate(row)));
      for (const past of [false, true])
        showSaved([...sheetKey, past], (sheet: Sheet | undefined) => sheet && {
          ...sheet,
          events: [...sheet.events.filter((event) => event.id !== saved.id), saved].sort((a, b) => a.date.localeCompare(b.date)),
        }, { loadsAgain: true });
      return { id: saved.id };
    } catch (cause) {
      return { left: refusal(row, cause) };
    }
  };
  const save = async () => {
    if (saving || !drafts.length) return;
    setSaving(true);
    setNotice(null);
    const failed: RowDraft[] = [];
    const saved: string[] = [];
    // One after another, so two rows never wait on each other's locks.
    for (const row of drafts) {
      const result = await saveRow({ ...row, error: null });
      if ("left" in result) failed.push(result.left);
      else saved.push(result.id);
    }
    setSaving(false);
    void queryClient.invalidateQueries({ queryKey: ["schedule"] });
    const titles = (list: RowDraft[]) => list.map((row) => row.draft.title.trim() || row.base.title);
    setNotice({ saved: titles(drafts.filter((row) => !failed.some((left) => left.base.id === row.base.id))), failed: titles(failed) });
    if (!failed.length) {
      reset();
      setFocus({ eventId: saved[0], at: "row" });
      return;
    }
    setFolds(failed.map((row) => row.base.id), false);
    setDrafts(failed);
    clear();
    setFocus({ eventId: failed[0].base.id, at: "title", roleId: failed[0].error?.roleId });
  };

  const remove = async () => {
    // A row that was never saved has nothing to delete.
    if (drafts.length && drafts.every((row) => row.isNew)) {
      await cancel();
      return;
    }
    const chosen = drafts.length ? drafts.map((row) => row.base) : rows.current.filter((event) => selected.includes(event.id));
    if (!chosen.length || saving) return;
    const ok = await confirmDialog({
      title: <Plural id="staffing-sheet.delete.title" count={chosen.length} one="Delete {count} row?" other="Delete {count} rows?" />,
      body: <>
        <p><T id="staffing-sheet.delete.body">These events move to Deleted Records, where an Admin can restore them.</T></p>
        <ul className="sheet-delete-list">{chosen.map((event) => <li key={event.id}>{formatBusinessDate(event.date)} · {event.title}</li>)}</ul>
      </>,
      confirmLabel: <T id="staffing-sheet.delete.confirm">Delete</T>,
      tone: "danger",
    });
    if (!ok) return;
    const ids = new Set(chosen.map((event) => event.id));
    setError("");
    setNotice(null);
    setSaving(true);
    try {
      await optimistic({
        queries: { queryKey: sheetKey },
        apply: (cached) => ({ ...(cached as Sheet), events: (cached as Sheet).events.filter((event) => !ids.has(event.id)) }),
        save: () => deletionsApi.remove("event", [...ids]),
      });
      reset();
      void queryClient.invalidateQueries({ queryKey: ["schedule"] });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // A full save is said briefly; a part of one stays until the next step.
  useEffect(() => {
    if (!notice || notice.failed.length) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return {
    canEdit, selected, drafts, saving, notice, error, focus, dirty,
    list, toggle, edit, addEvent, change, cancel, save, remove,
    focused: useCallback(() => setFocus(null), []),
  };
}

// The Staffing Sheet card's heading: Add Event, or what can be done with the
// selected rows, or with the ones being edited; then the fold button. Plain
// nodes, so the page editor can arrange each one.
export function sheetHeadingActions({ editing, folds }: { editing: SheetEditing; folds: SheetRowFolds }) {
  const { drafts, selected, saving, canEdit } = editing;
  const isEditing = drafts.length > 0;
  const picked = !isEditing && selected.length > 0;
  const allFolded = folds.listed.every((id) => folds.collapsed(id));
  return <>
    {(isEditing || picked) && <LayoutItem id="schedule.staffing.count" name="Selected Rows">
      <span className="sheet-heading-count" role="status">
        {isEditing
          ? <Plural id="staffing-sheet.editing.count" count={drafts.length} one="Editing {count} row" other="Editing {count} rows" />
          : <Plural id="staffing-sheet.selected.count" count={selected.length} one="{count} selected" other="{count} selected" />}
      </span>
    </LayoutItem>}
    {canEdit && !isEditing && !picked && <LayoutItem id="staffing-sheet.add-event" name="Add Event">
      <Button variant="outline" onClick={editing.addEvent}><Plus size={16} aria-hidden="true" /><T id="staffing-sheet.add-event">Add Event</T></Button>
    </LayoutItem>}
    {picked && <LayoutItem id="schedule.edit.button" name="Edit">
      <Button variant="outline" shortcut="edit-record" onClick={editing.edit}><Pencil size={16} aria-hidden="true" /><T id="schedule.edit.button">Edit</T></Button>
    </LayoutItem>}
    {isEditing && <LayoutItem id="staffing-sheet.save" name="Save Changes">
      <Button shortcut="save" disabled={saving} onClick={() => void editing.save()}><T id="shared.record-edit.save-changes">Save Changes</T></Button>
    </LayoutItem>}
    {(isEditing || picked) && <LayoutItem id="staffing-sheet.cancel" name="Cancel">
      <Button variant="outline" shortcut="cancel-editing" disabled={saving} onClick={() => void editing.cancel()}><T id="shared.record-edit.cancel">Cancel</T></Button>
    </LayoutItem>}
    {(isEditing || picked) && <LayoutItem id="staffing-sheet.delete" name="Delete">
      <Button variant="destructive-outline" disabled={saving} onClick={() => void editing.remove()}><Trash2 size={16} aria-hidden="true" /><T id="staffing-sheet.delete.confirm">Delete</T></Button>
    </LayoutItem>}
    {folds.listed.length > 0 && <LayoutItem id="schedule.staffing.collapse-all" name="Collapse All / Expand All">
      {/* Every row the sheet lists now (after the person filter and Show Past). */}
      <Button variant="outline" onClick={() => folds.set(folds.listed, !allFolded)}>
        {allFolded
          ? <><ChevronDown size={16} aria-hidden="true" /><T id="schedule.staffing.expand-all">Expand All</T></>
          : <><ChevronUp size={16} aria-hidden="true" /><T id="schedule.staffing.collapse-all">Collapse All</T></>}
      </Button>
    </LayoutItem>}
  </>;
}

const stamp = (assigneeId: string | null, time: string, date: string) => `${assigneeId}|${time}|${date}`;

// Who on the edited rows is already booked elsewhere, asked shortly after the
// typing stops. A role changed since the answer has none until the next one.
export function useDraftBookings(drafts: RowDraft[]): (event: SheetEvent) => SheetEvent {
  const [answer, setAnswer] = useState<{ bookings: SheetBookings; asked: Map<string, string> } | null>(null);
  const rows = drafts.map(({ draft }) => ({
    id: draft.id, title: draft.title, date: draft.date,
    roles: draft.roles.flatMap((role) => (role.assigneeId ? [{ id: role.id, assigneeId: role.assigneeId, time: role.time }] : [])),
  }));
  const question = rows.some((row) => row.roles.length) ? JSON.stringify(rows) : "";
  useEffect(() => {
    if (!question) return;
    const asked = JSON.parse(question) as typeof rows;
    let current = true;
    const timer = window.setTimeout(() => {
      scheduleApi.bookings({ rows: asked }).then((bookings) => {
        if (!current) return;
        setAnswer({ bookings, asked: new Map(asked.flatMap((row) => row.roles.map((role) => [role.id, stamp(role.assigneeId, role.time, row.date)]))) });
      // The warning is a help, not a rule: editing goes on without it.
      }, () => undefined);
    }, 300);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [question]);
  return (event) => ({
    ...event,
    roles: event.roles.map((role) => (answer?.asked.get(role.id) === stamp(role.assigneeId, role.time, event.date)
      ? { ...role, conflicts: answer.bookings[role.id] ?? [] } : role)),
  });
}
