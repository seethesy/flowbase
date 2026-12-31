import {
  sheetRowBase,
  type SheetEvent,
  type SheetEventCreate,
  type SheetEventUpdate,
  type SheetRole,
  type SheetRoleAdd,
} from "../../../shared/schedule";
import { defaultEventStatus } from "../../../shared/core-records";
import { formatBusinessDate } from "../../../shared/time";

// The staffing sheet's rows while they are edited: what each row was when it
// was opened (`base`) and what the person has made of it (`draft`). Nothing is
// saved until Save Changes, so Cancel only has to forget the draft.

export type RowError = {
  message: string;
  // Where the message shows: beside the event's name, a role, or at the top of the row.
  field?: "title";
  roleId?: string;
  // What someone else saved where this person typed something different.
  theirs?: Theirs[];
};
// `removed`: they took this role off.
export type Theirs = { text: string; removed?: true };
export type RowDraft = { base: SheetEvent; draft: SheetEvent; isNew: boolean; error: RowError | null };

export const openDraft = (event: SheetEvent): RowDraft => ({ base: event, draft: event, isNew: false, error: null });

// A row Add Event starts. Its id is the screen's own until it is saved.
export function newDraft(title: string, date: string): RowDraft {
  const event: SheetEvent = {
    id: crypto.randomUUID(), title, date, status: defaultEventStatus, internal: false, phases: [], notes: "", roles: [],
  };
  return { ...openDraft(event), isNew: true };
}

export const newRole = (event: SheetEvent, position: string, time: string): SheetRole => ({
  id: crypto.randomUUID(), eventId: event.id, position, assigneeId: null, personName: "", name: "", time, note: "", date: event.date,
});

// The row as it would be saved: no spaces around a text, and no empty phase.
function tidy(event: SheetEvent): SheetEvent {
  return {
    ...event,
    title: event.title.trim(),
    phases: event.phases.map((phase) => phase.trim()).filter(Boolean),
    notes: event.notes.trim(),
    roles: event.roles.map((role) => ({ ...role, personName: role.personName.trim(), time: role.time.trim(), note: role.note.trim() })),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const personOf = (role: SheetRole) => (role.assigneeId ? { assigneeId: role.assigneeId } : { person: role.personName });
const addedRole = (role: SheetRole): SheetRoleAdd =>
  ({ id: role.id, position: role.position, time: role.time, note: role.note, ...personOf(role) });

function changedRole(before: SheetRole, after: SheetRole) {
  const changes = {
    ...(after.position !== before.position && { position: after.position }),
    ...(!same(personOf(after), personOf(before)) && personOf(after)),
    ...(after.time !== before.time && { time: after.time }),
    ...(after.note !== before.note && { note: after.note }),
  };
  return Object.keys(changes).length ? [{ id: after.id, ...changes }] : [];
}

function changedRoles(before: SheetRole[], after: SheetRole[]) {
  const roles = {
    remove: before.filter((role) => !after.some((each) => each.id === role.id)).map((role) => role.id),
    update: after.flatMap((role) => {
      const was = before.find((each) => each.id === role.id);
      return was ? changedRole(was, role) : [];
    }),
    add: after.filter((role) => !before.some((each) => each.id === role.id)).map(addedRole),
  };
  return roles.remove.length || roles.update.length || roles.add.length ? { roles } : {};
}

// Only what the person changed, or null when the row is as it was.
export function draftChanges(row: Pick<RowDraft, "base" | "draft">): SheetEventUpdate | null {
  const before = tidy(row.base);
  const after = tidy(row.draft);
  const changes: SheetEventUpdate = {
    ...(after.title !== before.title && { title: after.title }),
    ...(after.date !== before.date && { date: after.date }),
    ...(after.internal !== before.internal && { internal: after.internal }),
    ...(!same(after.phases, before.phases) && { phases: after.phases }),
    ...(after.notes !== before.notes && { notes: after.notes }),
    ...changedRoles(before.roles, after.roles),
  };
  return Object.keys(changes).length ? changes : null;
}
export const isChanged = (row: RowDraft) => draftChanges(row) !== null;

// What Save Changes sends: the changes with the row they were made on, so the
// server can tell when someone else changed it meanwhile.
export function draftUpdate(row: RowDraft): SheetEventUpdate | null {
  const changes = draftChanges(row);
  return changes && { ...changes, base: sheetRowBase(row.base) };
}
export function draftCreate({ draft }: RowDraft): SheetEventCreate {
  const { title, date, internal, phases, notes, roles } = tidy(draft);
  return { title, date, internal, phases, notes, roles: roles.map(addedRole) };
}

// Someone else saved the row first: their row, with this person's changes on
// it. `theirs` lists what they saved in the places this person changed too.
export function rebaseDraft(row: RowDraft, latest: SheetEvent): { row: RowDraft; theirs: Theirs[] } {
  const { base, draft } = row;
  const theirs: Theirs[] = [];
  const merge = <V>(was: V, mine: V, now: V, shown: string): V => {
    if (same(mine, was)) return now;
    if (!same(now, was) && !same(now, mine)) theirs.push({ text: shown || "—" });
    return mine;
  };
  const roleText = (role: SheetRole) => [role.position, role.name, role.time, role.note].filter(Boolean).join(" · ");
  const kept = latest.roles.flatMap((now) => {
    const was = base.roles.find((role) => role.id === now.id);
    const mine = draft.roles.find((role) => role.id === now.id);
    if (!was) return [now];
    if (!mine) {
      if (changedRole(was, now).length) theirs.push({ text: roleText(now) });
      return [];
    }
    const clashes = theirs.length;
    const who = (role: SheetRole) => ({ assigneeId: role.assigneeId, personName: role.personName, name: role.name });
    const merged: SheetRole = {
      ...now,
      ...merge(who(was), who(mine), who(now), roleText(now)),
      position: merge(was.position, mine.position, now.position, roleText(now)),
      time: merge(was.time, mine.time, now.time, roleText(now)),
      note: merge(was.note, mine.note, now.note, roleText(now)),
    };
    // One line for a role, however many of its parts differ.
    theirs.splice(clashes + 1);
    return [merged];
  });
  // A role the other person removed stays only where this person changed it; it
  // is added again on Save Changes.
  const own = draft.roles.filter((role) => {
    if (latest.roles.some((each) => each.id === role.id)) return false;
    const was = base.roles.find((each) => each.id === role.id);
    if (!was) return true;
    if (!changedRole(was, role).length) return false;
    theirs.push({ text: roleText(was), removed: true });
    return true;
  });
  const merged: SheetEvent = {
    ...latest,
    title: merge(base.title, draft.title, latest.title, latest.title),
    date: merge(base.date, draft.date, latest.date, formatBusinessDate(latest.date)),
    internal: merge(base.internal, draft.internal, latest.internal, ""),
    phases: merge(base.phases, draft.phases, latest.phases, latest.phases.join(" · ")),
    notes: merge(base.notes, draft.notes, latest.notes, latest.notes),
    roles: [...kept, ...own],
  };
  return { row: { ...row, base: latest, draft: merged }, theirs };
}

// The rows the sheet lists while some are edited: an edited row keeps its
// place and stays listed whatever the filters say, and a new one comes first on
// its day.
export function rowsWithDrafts(listed: SheetEvent[], drafts: RowDraft[]): SheetEvent[] {
  const rows = listed.map((event) => drafts.find((row) => row.base.id === event.id)?.base ?? event);
  for (const { base } of drafts) {
    if (rows.some((event) => event.id === base.id)) continue;
    const at = rows.findIndex((event) => event.date >= base.date);
    rows.splice(at < 0 ? rows.length : at, 0, base);
  }
  return rows;
}

// Whether each listed row is the first of its day, so the day's date shows once.
export const firstOfDay = (rows: { date: string }[]): boolean[] =>
  rows.map((row, index) => index === 0 || rows[index - 1].date !== row.date);
