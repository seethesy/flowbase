import { describe, expect, it } from "vitest";
import type { TaskTemplate } from "../../shared/tasks";
import {
  asksBackfill,
  assigneeOf,
  assigneeValue,
  draftChanged,
  draftOf,
  draftValid,
  dueParts,
  templateInput,
} from "../../src/features/settings/automatic-tasks-draft";

// Settings › Events › Automatic tasks: a template card's draft, when a save
// asks to add the tasks to booked events, and the items' due wording.
const itemId = "a0000000-0000-4000-8000-000000000011";
const person = "a0000000-0000-4000-8000-000000000021";
const template = (change: Partial<TaskTemplate> = {}): TaskTemplate => ({
  id: "a0000000-0000-4000-8000-000000000001",
  name: "Wedding prep",
  sopUrl: null,
  sopId: null,
  matchCatalogId: null,
  matchLineKind: "menu",
  autoAdd: "off",
  autoEventTypes: [],
  items: [{ id: itemId, title: "Order flowers", type: "production", offsetDays: -3, time: "10:00", position: null, assignTo: "nobody", assigneeId: null }],
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  ...change,
});

describe("automatic tasks draft", () => {
  it("starts unchanged and notices a new choice or assignee", () => {
    const saved = template();
    const draft = draftOf(saved);
    expect(draftChanged(saved, draft)).toBe(false);
    expect(draftChanged(saved, { ...draft, autoAdd: "all" })).toBe(true);
    expect(draftChanged(saved, { ...draft, assignees: { [itemId]: { assignTo: "salespeople", assigneeId: null } } })).toBe(true);
    const typed = template({ autoAdd: "types", autoEventTypes: ["Wedding"] });
    expect(draftChanged(typed, { ...draftOf(typed), autoEventTypes: ["wedding"] })).toBe(false);
  });

  it("asks to add the tasks to booked events when a save turns the template on or adds event types", () => {
    const off = template();
    expect(asksBackfill(off, { ...draftOf(off), autoAdd: "types", autoEventTypes: ["Wedding"] })).toBe(true);
    expect(asksBackfill(off, { ...draftOf(off), autoAdd: "all" })).toBe(true);
    expect(asksBackfill(off, draftOf(off))).toBe(false);
    const weddings = template({ autoAdd: "types", autoEventTypes: ["Wedding"] });
    expect(asksBackfill(weddings, { ...draftOf(weddings), autoEventTypes: ["Wedding", "Corporate"] })).toBe(true);
    expect(asksBackfill(weddings, { ...draftOf(weddings), autoEventTypes: [] , autoAdd: "off" })).toBe(false);
    expect(asksBackfill(weddings, { ...draftOf(weddings), assignees: { [itemId]: { assignTo: "salespeople", assigneeId: null } } })).toBe(false);
    expect(asksBackfill(weddings, { ...draftOf(weddings), autoAdd: "all" })).toBe(true);
    const all = template({ autoAdd: "all" });
    expect(asksBackfill(all, { ...draftOf(all), autoAdd: "types", autoEventTypes: ["Wedding"] })).toBe(false);
  });

  it("can't save These event types with none picked", () => {
    expect(draftValid({ ...draftOf(template()), autoAdd: "types" })).toBe(false);
    expect(draftValid({ ...draftOf(template()), autoAdd: "types", autoEventTypes: ["Wedding"] })).toBe(true);
  });

  it("sends the whole template with the draft's choices", () => {
    const saved = template({ autoAdd: "all" });
    const input = templateInput(saved, { autoAdd: "types", autoEventTypes: ["Wedding"], assignees: { [itemId]: { assignTo: "person", assigneeId: person } } });
    expect(input).toMatchObject({ name: "Wedding prep", matchLineKind: "menu", autoAdd: "types", autoEventTypes: ["Wedding"] });
    expect(input.items).toEqual([{ id: itemId, title: "Order flowers", type: "production", offsetDays: -3, time: "10:00", position: null, assignTo: "person", assigneeId: person }]);
    expect(templateInput(saved, { ...draftOf(saved), autoAdd: "all", autoEventTypes: ["Wedding"] }).autoEventTypes).toEqual([]);
  });

  it("encodes the assignee as one dropdown value", () => {
    for (const choice of [{ assignTo: "nobody", assigneeId: null }, { assignTo: "salespeople", assigneeId: null }, { assignTo: "person", assigneeId: person }] as const)
      expect(assigneeOf(assigneeValue(choice))).toEqual(choice);
  });

  it("words when each item is due", () => {
    expect(dueParts({ offsetDays: -3, time: "10:00" })).toEqual({ when: "before", days: 3, time: "10:00 AM" });
    expect(dueParts({ offsetDays: 0, time: null })).toEqual({ when: "on", days: 0, time: null });
    expect(dueParts({ offsetDays: 1, time: "16:30" })).toEqual({ when: "after", days: 1, time: "4:30 PM" });
  });
});
