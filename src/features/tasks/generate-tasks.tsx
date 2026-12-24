import { useState } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import type { TaskCreateManyResult } from "../../../shared/tasks";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AppDialog, Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { tasksApi } from "../../services/tasks";
import { suggestionRows } from "./review-rows";
import { TaskReviewDialog } from "./task-review-list";

// Generate tasks on an event: what the templates whose Suggest for rule
// matches the event suggest, in the review list with nothing ticked, grouped
// by template, and the template tasks the event already has listed apart.
// Nothing is created until Create. The suggestions are read each time it opens.

// The event's open suggestions, for the Tasks card's empty state and the dialog.
export function useTaskSuggestions(eventId: string, enabled = true) {
  return useResource(["tasks", "suggestions", eventId], () => tasksApi.suggestions(eventId), { enabled });
}

export function GenerateTasksDialog({ event, onClose, onCreated }: {
  event: Pick<FlowEvent, "id" | "title">;
  onClose: () => void;
  onCreated: (result: TaskCreateManyResult) => void;
}) {
  // Read fresh on open: what another person created since is not offered again.
  const [opened] = useState(() => Date.now());
  const suggestions = useResource(["tasks", "suggestions", event.id, opened], () => tasksApi.suggestions(event.id));
  const title = <T id="tasks.generate-tasks.title">Generate Tasks</T>;
  if (!suggestions.data)
    return (
      // The same sheet as the list it turns into, so it doesn't jump.
      <AppDialog open size="lg" className="task-review" title={title} onClose={onClose}
        actions={<Button variant="outline" onClick={onClose}><T id="tasks.generate-tasks.close">Close</T></Button>}>
        {suggestions.error ? <ErrorText message={suggestions.error} /> : <LoadingSkeleton />}
      </AppDialog>
    );
  const data = suggestions.data;
  return (
    <TaskReviewDialog
      mode="generate"
      title={title}
      fixedRecord
      rows={suggestionRows(data)}
      shared={{ record: { kind: "event", id: event.id, title: event.title }, due: "template", assigneeIds: "template", managerIds: null }}
      groups={data.groups.map((group) => ({ key: group.templateId, name: group.templateName }))}
      alreadyOn={data.alreadyOn}
      empty={<T id="tasks.generate-tasks.every-suggested">Every suggested task is already on this event.</T>}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}
