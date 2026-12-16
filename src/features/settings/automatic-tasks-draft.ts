import type { TaskTemplate, TaskTemplateAssignTo, TaskTemplateAutoAdd, TaskTemplateInput } from "../../../shared/tasks";
import { formatBusinessTime } from "../../../shared/time";

// Settings › Events › Automatic tasks: one template card's unsaved choices
// (which events it adds itself to, and who gets each item's task), whether a
// save calls for the "add to booked events" question, and the template input
// the save sends.

export type AutoTasksDraft = {
  autoAdd: TaskTemplateAutoAdd;
  autoEventTypes: string[];
  // By item id: who gets the item's task.
  assignees: Record<string, { assignTo: TaskTemplateAssignTo; assigneeId: string | null }>;
};

export const draftOf = (template: TaskTemplate): AutoTasksDraft => ({
  autoAdd: template.autoAdd,
  autoEventTypes: template.autoAdd === "types" ? [...template.autoEventTypes] : [],
  assignees: Object.fromEntries(template.items.map((item) => [item.id, { assignTo: item.assignTo, assigneeId: item.assigneeId }])),
});

const key = (type: string) => type.trim().toLowerCase();
const sameTypes = (a: string[], b: string[]) =>
  a.length === b.length && a.every((type) => b.some((other) => key(other) === key(type)));

// The draft's types when it is "These event types"; none otherwise.
const typesOf = (draft: Pick<AutoTasksDraft, "autoAdd" | "autoEventTypes">) => draft.autoAdd === "types" ? draft.autoEventTypes : [];

export function draftChanged(template: TaskTemplate, draft: AutoTasksDraft) {
  const saved = draftOf(template);
  return saved.autoAdd !== draft.autoAdd ||
    !sameTypes(typesOf(saved), typesOf(draft)) ||
    template.items.some((item) => {
      const now = draft.assignees[item.id];
      return now && (now.assignTo !== item.assignTo || (now.assignTo === "person" && now.assigneeId !== item.assigneeId));
    });
}

// Saving asks whether to add the tasks to upcoming booked events when it
// turns the template on, makes it All events, or adds an event type.
export function asksBackfill(template: TaskTemplate, draft: AutoTasksDraft) {
  if (draft.autoAdd === "off") return false;
  if (template.autoAdd === "off") return true;
  if (draft.autoAdd === "all") return template.autoAdd !== "all";
  if (template.autoAdd === "all") return false;
  return typesOf(draft).some((type) => !template.autoEventTypes.some((saved) => key(saved) === key(type)));
}

// A draft with "These event types" and none picked can't be saved.
export const draftValid = (draft: AutoTasksDraft) =>
  draft.autoAdd !== "types" || draft.autoEventTypes.length > 0;

// The whole template as the save sends it: its own fields kept, the
// draft's choices applied.
export function templateInput(template: TaskTemplate, draft: AutoTasksDraft): TaskTemplateInput {
  return {
    name: template.name,
    sopUrl: template.sopUrl,
    sopId: template.sopId,
    matchCatalogId: template.matchCatalogId,
    matchLineKind: template.matchLineKind,
    autoAdd: draft.autoAdd,
    autoEventTypes: typesOf(draft),
    items: template.items.map((item) => {
      const choice = draft.assignees[item.id] ?? { assignTo: item.assignTo, assigneeId: item.assigneeId };
      return {
        id: item.id,
        title: item.title,
        type: item.type,
        offsetDays: item.offsetDays,
        time: item.time,
        position: item.position,
        assignTo: choice.assignTo,
        assigneeId: choice.assignTo === "person" ? choice.assigneeId : null,
      };
    }),
  };
}

// When an item is due, in parts for its wording: "3 days before, 10:00 AM",
// "Event day, at the event's start".
export function dueParts(item: { offsetDays: number; time: string | null }) {
  return {
    when: item.offsetDays < 0 ? "before" as const : item.offsetDays > 0 ? "after" as const : "on" as const,
    days: Math.abs(item.offsetDays),
    time: item.time ? formatBusinessTime(item.time) : null,
  };
}

// The Assignee choice as one dropdown value: nobody, the event's
// salespeople, or "person:<id>".
export const assigneeValue = (choice: { assignTo: TaskTemplateAssignTo; assigneeId: string | null }) =>
  choice.assignTo === "person" && choice.assigneeId ? `person:${choice.assigneeId}` : choice.assignTo === "salespeople" ? "salespeople" : "nobody";
export const assigneeOf = (value: string): { assignTo: TaskTemplateAssignTo; assigneeId: string | null } =>
  value.startsWith("person:") ? { assignTo: "person", assigneeId: value.slice("person:".length) }
    : value === "salespeople" ? { assignTo: "salespeople", assigneeId: null } : { assignTo: "nobody", assigneeId: null };
