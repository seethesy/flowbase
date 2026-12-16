import { useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, X } from "lucide-react";
import type { TaskTemplate, TaskTemplateAutoAdd } from "../../../shared/tasks";
import { Button, EmptyState, ErrorText, HintTip, LoadingSkeleton, Section, confirmDialog, showToast } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { peopleOptions } from "../../components/ui/people-picker";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { LayoutRow } from "../../app/live-edit/layout-row";
import { Plural, T, useCopy } from "../../app/copy";
import { tasksApi } from "../../services/tasks";
import { allPages, inventoryApi } from "../../services/core";
import { useBusinessSettings } from "../../services/settings";
import { useActiveStaff } from "../tasks/task-form";
import {
  asksBackfill,
  assigneeOf,
  assigneeValue,
  draftChanged,
  draftOf,
  draftValid,
  dueParts,
  templateInput,
  type AutoTasksDraft,
} from "./automatic-tasks-draft";
import "./automatic-tasks.css";

// Settings › Events › Automatic tasks: one card per active task template,
// saying which booked events it adds its tasks to and who gets each item's
// task. Changing them needs tasks.templates; without it the page reads only.
// A save that turns a template on or adds event types asks whether to add its
// tasks to the upcoming booked events that now match. The template's name,
// items, SOP and proposal matches are edited at /tasks/templates.

export const templateEditLink = (id: string) => `/tasks/templates?edit=${encodeURIComponent(id)}`;
export const newTemplateLink = "/tasks/templates?new=1";
export const automaticTasksLink = "/settings?view=events&tab=automatic-tasks";

// "Added automatically to: All events", linking to this page: what the task
// templates page shows in place of the choice.
export function AddedAutomaticallyTo({ template }: { template: Pick<TaskTemplate, "autoAdd" | "autoEventTypes"> | null }) {
  const autoAdd = template?.autoAdd ?? "off";
  const value = autoAdd === "all" ? <T id="settings.automatic-tasks.all-events">All events</T>
    : autoAdd === "types" ? template!.autoEventTypes.join(", ")
    : <T id="settings.automatic-tasks.off">Off</T>;
  return (
    <p className="auto-added-to">
      <T id="settings.automatic-tasks.added-to" values={{ value }}>{"Added automatically to: {value}"}</T>
      {" "}<Link to={automaticTasksLink}><T id="settings.automatic-tasks.change">Change in Automatic tasks</T></Link>
    </p>
  );
}

export function AutomaticTasksCard() {
  const templates = useResource(["tasks", "templates"], () => tasksApi.templates());
  const manage = usePermissions().can("tasks.templates");
  return (
    <Section title={<T id="settings.automatic-tasks.title">Automatic tasks</T>}
      action={manage && <Link className="btn btn-outline" to={newTemplateLink}><T id="settings.automatic-tasks.new-template">New template</T></Link>}>
      <LayoutRow rowKey="automatic-tasks.hint"><p className="settings-hint">
        <T id="settings.automatic-tasks.hint">{"Task templates add their tasks to an event when it is booked. Choose which events each one adds itself to and who gets each task."}</T>
      </p></LayoutRow>
      {templates.error ? <ErrorText message={templates.error} />
        : !templates.data ? <LoadingSkeleton />
        : templates.data.length ? (
          <div className="auto-templates">
            {templates.data.map((template) => (
              <TemplateCard key={`${template.id}:${template.updatedAt}`} template={template} manage={manage} onSaved={templates.reload} />
            ))}
          </div>
        ) : (
          <EmptyState icon={ClipboardList} title={<T id="settings.automatic-tasks.empty">No task templates yet.</T>}
            action={manage ? { label: <T id="settings.automatic-tasks.empty-new">New template</T>, to: newTemplateLink } : undefined} />
        )}
    </Section>
  );
}

function TemplateCard({ template, manage, onSaved }: { template: TaskTemplate; manage: boolean; onSaved: () => void }) {
  const [draft, setDraft] = useState<AutoTasksDraft>(() => draftOf(template));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headingId = `auto-template-${template.id}`;
  const changed = draftChanged(template, draft);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const ask = asksBackfill(template, draft);
      await tasksApi.updateTemplate(template.id, templateInput(template, draft));
      if (ask) await offerBackfill(template.id);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="auto-template" aria-labelledby={headingId}>
      <header className="auto-template__head">
        <h3 id={headingId}>{template.name}</h3>
        {manage && <Link className="btn btn-ghost" to={templateEditLink(template.id)}><T id="settings.automatic-tasks.edit-template">Edit template</T></Link>}
      </header>
      <AddTo template={template} draft={draft} manage={manage} onChange={(change) => setDraft({ ...draft, ...change })} />
      <ol className="auto-template__items">
        {template.items.map((item) => (
          <li key={item.id} className="auto-template__item">
            <span className="auto-template__item-text">
              <strong>{item.title}</strong>
              <small><DueText offsetDays={item.offsetDays} time={item.time} /></small>
            </span>
            <AssigneeChoice title={item.title} manage={manage} value={assigneeValue(draft.assignees[item.id] ?? item)}
              onChange={(value) => setDraft({ ...draft, assignees: { ...draft.assignees, [item.id]: assigneeOf(value) } })} />
          </li>
        ))}
      </ol>
      <ErrorText message={error} />
      {manage && (
        <div className="auto-template__actions">
          <Button type="button" disabled={busy || !changed || !draftValid(draft)} onClick={() => void save()}>
            <T id="settings.automatic-tasks.save">Save</T>
          </Button>
        </div>
      )}
    </article>
  );
}

// After a save that turned the template on or added types: the server's
// counts, then the question, then the toast.
async function offerBackfill(templateId: string) {
  const preview = await tasksApi.previewBackfill(templateId);
  if (!preview.events) return;
  const add = await confirmDialog({
    title: <Plural id="settings.automatic-tasks.backfill.title" count={preview.events}
      one="Add these tasks to the {count} upcoming booked event that matches?"
      other="Add these tasks to the {count} upcoming booked events that match?" />,
    body: <Plural id="settings.automatic-tasks.backfill.body" count={preview.tasks}
      one="{count} task will be added." other="{count} tasks will be added." />,
    confirmLabel: <Plural id="settings.automatic-tasks.backfill.confirm" count={preview.events}
      one="Add to {count} event" other="Add to {count} events" />,
    cancelLabel: <T id="settings.automatic-tasks.backfill.not-now">Not now</T>,
  });
  if (!add) return;
  const done = await tasksApi.backfill(templateId);
  showToast({
    check: true,
    text: <T id="settings.automatic-tasks.backfill.done" values={{ tasks: done.tasks, events: done.events }}>{"{tasks} tasks added to {events} events."}</T>,
  });
}

// "Add automatically to": Off, All events or These event types, with the
// event types picker and the proposal condition under it.
function AddTo({ template, draft, manage, onChange }: {
  template: TaskTemplate;
  draft: AutoTasksDraft;
  manage: boolean;
  onChange: (change: Partial<AutoTasksDraft>) => void;
}) {
  const label = useCopy("settings.automatic-tasks.add-to", "Add automatically to");
  const off = useCopy("settings.automatic-tasks.off", "Off");
  const all = useCopy("settings.automatic-tasks.all-events", "All events");
  const types = useCopy("settings.automatic-tasks.event-types", "These event types");
  const typesLabel = useCopy("settings.automatic-tasks.pick-types", "Event types for {name}", { name: template.name });
  const options: { value: TaskTemplateAutoAdd; label: string }[] = [
    { value: "off", label: off },
    { value: "all", label: all },
    { value: "types", label: types },
  ];
  const eventTypes = useBusinessSettings().lists.event_type ?? [];
  const offered = [
    ...eventTypes.filter((value) => !value.archived).map((value) => value.label),
    ...draft.autoEventTypes.filter((type) => !eventTypes.some((value) => !value.archived && value.label.toLowerCase() === type.toLowerCase())),
  ];
  const chosen = offered.filter((type) => draft.autoEventTypes.some((picked) => picked.toLowerCase() === type.toLowerCase()));
  return (
    <div className="auto-template__add-to">
      <div className="auto-template__choice">
        <span className="auto-template__label">{label}</span>
        {manage
          ? <SegmentedControl label={label} value={draft.autoAdd} options={options}
            onChange={(autoAdd) => onChange({ autoAdd, autoEventTypes: autoAdd === "types" ? draft.autoEventTypes : [] })} />
          : <span className="auto-template__value">{options.find((option) => option.value === draft.autoAdd)?.label}{draft.autoAdd === "types" && `: ${chosen.join(", ")}`}</span>}
        <HintTip field={all}><T id="settings.automatic-tasks.all-events-hint">Client events. Pick Internal on its own to include internal events.</T></HintTip>
      </div>
      {manage && draft.autoAdd === "types" && (
        <div className="auto-template__types">
          <Dropdown multiple checkboxes searchable aria-label={typesLabel} value={chosen}
            summary={<T id="settings.automatic-tasks.choose-types">Choose event types</T>}
            onValueChange={(next) => onChange({ autoEventTypes: next })}
            options={offered.map((type) => ({ value: type, text: type, label: type }))} />
          {chosen.map((type) => (
            <TypeBubble key={type} type={type} onRemove={() => onChange({ autoEventTypes: chosen.filter((other) => other !== type) })} />
          ))}
          {!chosen.length && <span className="auto-template__missing" role="alert"><T id="settings.automatic-tasks.no-types">Pick at least one event type.</T></span>}
        </div>
      )}
      {draft.autoAdd !== "off" && <ProposalCondition template={template} />}
    </div>
  );
}

function TypeBubble({ type, onRemove }: { type: string; onRemove: () => void }) {
  const remove = useCopy("shared.add-form.remove", "Remove {name}", { name: type });
  return (
    <span className="type-bubble">
      {type}
      <button type="button" className="picked-bubble__remove" aria-label={remove} onClick={onRemove}>
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

// The template's Service offering or Proposal line type match, which narrows
// either choice: "Only when the proposal has Full bar service."
function ProposalCondition({ template }: { template: TaskTemplate }) {
  const services = useResource(["inventory", "service-options"], () => allPages((cursor) => inventoryApi.list({ kind: "service" }, cursor)),
    { reference: true, enabled: Boolean(template.matchCatalogId) });
  if (!template.matchCatalogId && !template.matchLineKind) return null;
  const service = template.matchCatalogId ? services.data?.find((item) => item.id === template.matchCatalogId)?.name ?? "" : "";
  const line = template.matchLineKind ?? "";
  return (
    <p className="auto-template__condition">
      {service && line
        ? <T id="settings.automatic-tasks.condition-both" values={{ service, line }}>{"Only when the proposal has {service} and a {line} line."}</T>
        : service
          ? <T id="settings.automatic-tasks.condition-service" values={{ service }}>{"Only when the proposal has {service}."}</T>
          : line
            ? <T id="settings.automatic-tasks.condition-line" values={{ line }}>{"Only when the proposal has a {line} line."}</T>
            : <T id="settings.automatic-tasks.condition-offering">Only when the proposal has its service offering.</T>}
    </p>
  );
}

// "3 days before, 10:00 AM", "Event day, at the event's start".
function DueText({ offsetDays, time }: { offsetDays: number; time: string | null }) {
  const due = dueParts({ offsetDays, time });
  const day = due.when === "on"
    ? <T id="settings.automatic-tasks.due.event-day">Event day</T>
    : due.when === "before"
      ? <Plural id="settings.automatic-tasks.due.before" count={due.days} one="{count} day before" other="{count} days before" />
      : <Plural id="settings.automatic-tasks.due.after" count={due.days} one="{count} day after" other="{count} days after" />;
  return <>{day}, {due.time ?? <T id="settings.automatic-tasks.due.event-start">{"at the event's start"}</T>}</>;
}

// The item's Assignee: Nobody (Needs delegation), the event's salespeople, or
// one person from the people picker's list.
export function AssigneeChoice({ title, manage, value, onChange }: { title: string; manage: boolean; value: string; onChange: (value: string) => void }) {
  const staff = useActiveStaff();
  const label = useCopy("settings.automatic-tasks.assignee-for", "Assignee for {title}", { title });
  const nobody = useCopy("settings.automatic-tasks.assignee.nobody", "Nobody (Needs delegation)");
  const salespeople = useCopy("settings.automatic-tasks.assignee.salespeople", "Event's salespeople");
  const assigneeLabel = useCopy("settings.automatic-tasks.assignee", "Assignee");
  const people = peopleOptions(staff, "assignees");
  const picked = value.startsWith("person:") ? value.slice("person:".length) : "";
  const options = [
    { value: "nobody", text: nobody, label: nobody },
    { value: "salespeople", text: salespeople, label: salespeople },
    ...people.map((person) => ({ value: `person:${person.id}`, text: person.name, label: person.name })),
    // A named person who has left still shows as chosen.
    ...(picked && !people.some((person) => person.id === picked) ? [{ value, text: "-", label: "-" }] : []),
  ];
  if (!manage)
    return <span className="auto-template__assignee">{assigneeLabel}: {options.find((option) => option.value === value)?.label ?? nobody}</span>;
  return (
    <label className="auto-template__assignee">
      <span>{assigneeLabel}</span>
      <Dropdown searchable aria-label={label} value={value} onValueChange={onChange} options={options} />
    </label>
  );
}
