import { describe, expect, it } from "vitest";
import type { SheetEvent, SheetRole } from "../../shared/schedule";
import {
  draftChanges, draftCreate, draftUpdate, firstOfDay, isChanged, newDraft, newRole, openDraft, rebaseDraft, rowsWithDrafts, type RowDraft,
} from "../../src/features/staff/sheet-draft";

// A staffing sheet row's draft: what Save Changes sends, what counts as a
// change, and what happens when someone else saved the row first.
const ian = "a1000000-0000-4000-8000-000000000001";
const id = (n: number) => `c1000000-0000-4000-8000-00000000000${n}`;
const role = (n: number, position: string, input: Partial<SheetRole> = {}): SheetRole => ({
  id: id(n), eventId: id(9), position, assigneeId: null, personName: "", name: "", time: "4PM–10PM", note: "", date: "2026-12-12", ...input,
});
const gala: SheetEvent = {
  id: id(9), title: "Harbor party", date: "2026-12-12", status: "preparation", internal: false, phases: ["3PM Set up"], notes: "Side door",
  roles: [role(1, "Captain", { assigneeId: ian, name: "Ian Park" }), role(2, "Server")],
};
const edited = (input: Partial<SheetEvent>): RowDraft => ({ ...openDraft(gala), draft: { ...gala, ...input } });

describe("what Save Changes sends", () => {
  it("is nothing for a row as it was, spaces and an empty new phase aside", () => {
    expect(isChanged(openDraft(gala))).toBe(false);
    expect(draftUpdate(edited({ title: "Harbor party ", phases: ["3PM Set up", " "], notes: "Side door\n" }))).toBeNull();
  });
  it("is only what changed, with the row it was changed on", () => {
    const added = { ...newRole(gala, "Driver", "3PM"), personName: "Ian or John", name: "Ian or John" };
    const row = edited({ notes: "North door", roles: [{ ...gala.roles[0], assigneeId: null, name: "" }, added] });
    expect(draftChanges(row)).toEqual({
      notes: "North door",
      roles: { remove: [id(2)], update: [{ id: id(1), person: "" }], add: [{ id: added.id, position: "Driver", time: "3PM", note: "", person: "Ian or John" }] },
    });
    expect(draftUpdate(row)?.base).toMatchObject({ title: "Harbor party", notes: "Side door", roles: [{ id: id(1), assigneeId: ian }, { id: id(2) }] });
  });
  it("is the whole row for a new event, which has nothing to ask about until something is typed", () => {
    const row = newDraft("New Event", "2026-12-12");
    expect(isChanged(row)).toBe(false);
    expect(draftCreate(row)).toEqual({ title: "New Event", date: "2026-12-12", internal: false, phases: [], notes: "", roles: [] });
  });
});

describe("Cancel", () => {
  it("has the row as it was: a draft never changes it", () => {
    const row = edited({ title: "Other", phases: [], roles: [] });
    expect(row.base).toEqual(gala);
    expect(row.base.roles).toHaveLength(2);
  });
});

describe("a row someone else saved first", () => {
  it("takes their changes and keeps this person's", () => {
    const { row, theirs } = rebaseDraft(edited({ notes: "North door" }), { ...gala, title: "Harbor gala", roles: [...gala.roles, role(3, "Driver")] });
    expect(row.draft).toMatchObject({ title: "Harbor gala", notes: "North door" });
    expect(row.draft.roles).toHaveLength(3);
    expect(theirs).toEqual([]);
    expect(draftChanges(row)).toEqual({ notes: "North door" });
  });
  it("lists what they saved where both changed the same thing", () => {
    const mine = edited({ notes: "North door", roles: [gala.roles[0], { ...gala.roles[1], time: "5PM" }] });
    const { row, theirs } = rebaseDraft(mine, { ...gala, notes: "", roles: [gala.roles[0], { ...gala.roles[1], time: "6PM" }] });
    expect(theirs).toEqual([{ text: "Server · 6PM" }, { text: "—" }]);
    expect(row.draft.roles[1].time).toBe("5PM");
  });
  it("keeps a role they removed only where this person changed it, and says so", () => {
    const latest = { ...gala, roles: [] };
    const { row, theirs } = rebaseDraft(edited({ roles: [gala.roles[0], { ...gala.roles[1], time: "5PM" }] }), latest);
    expect(row.draft.roles.map((each) => each.position)).toEqual(["Server"]);
    expect(theirs).toEqual([{ text: "Server · 4PM–10PM", removed: true }]);
    expect(draftChanges(row)?.roles?.add).toHaveLength(1);
  });
});

describe("the listed rows", () => {
  const on = (n: number, date: string): SheetEvent => ({ ...gala, id: id(n), date });
  it("have the date on each day's first row, also after a filter took the first away", () => {
    const rows = [on(1, "2026-12-12"), on(2, "2026-12-12"), on(3, "2026-12-12"), on(4, "2026-12-13")];
    expect(firstOfDay(rows)).toEqual([true, false, false, true]);
    expect(firstOfDay(rows.slice(1))).toEqual([true, false, true]);
  });
  it("keep an edited row the filters leave out, and put a new one first on its day", () => {
    const rows = [on(1, "2026-12-11"), on(2, "2026-12-12"), on(4, "2026-12-13")];
    const fresh = newDraft("New Event", "2026-12-12");
    expect(rowsWithDrafts(rows, [fresh]).map((event) => event.id)).toEqual([id(1), fresh.base.id, id(2), id(4)]);
    const moved = { ...openDraft(rows[1]), draft: { ...rows[1], date: "2026-12-20" } };
    expect(rowsWithDrafts([rows[0], rows[2]], [moved]).map((event) => event.id)).toEqual([id(1), id(2), id(4)]);
  });
});
