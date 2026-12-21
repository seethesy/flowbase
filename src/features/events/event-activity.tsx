import { Block, PageGrid } from "../../app/live-edit/page-grid";
import type { HistoryEntry } from "../../../shared/audit";
import { eventStatusDetailLabels, internalStatusLabels, isInternalStatus, type EventStatus } from "../../../shared/core-records";
import { pipelineLabels, type PipelineStatus } from "../../../shared/pipeline";
import { formatCents } from "../../../shared/payments";
import { formatBusinessDateTime } from "../../../shared/time";
import { LoadMore, usePagedList } from "../../app/paging";
import { Button, LoadingSkeleton, Section, ErrorText } from "../../components/shared";
import { useResource } from "../../app/useResource";
import { preparationApi } from "../../services/preparation";
import { eventsApi } from "../../services/core";
import { LabelT, T } from "../../app/copy";
import { useState, type ReactNode } from "react";
import "./event-activity.css";

// The event hub's history section: the event's status history
// and change history, for anyone who can open
// the event. (The tasks section is in task-lists.)

const stamp = formatBusinessDateTime;

// Field names as the event form labels them.
const fieldLabels: Record<string, string> = {
  title: "Title",
  date: "Date",
  startTime: "Start time",
  endTime: "End time",
  client: "Client",
  pocContactId: "Point of contact",
  venue: "Venue",
  address: "Address",
  areas: "Areas",
  eventType: "Event type",
  serviceType: "Service type",
  foodServiceStyle: "Food service style",
  guestCount: "Guests",
  servingsCount: "Servings",
  assignedSalespersonId: "Salesperson",
  productionLeadId: "Production Lead",
  assistantLeadIds: "Assistant Leads",
  dressCode: "Dress code",
  timeNote: "Time note",
  // No longer fields; kept so older entries keep their labels.
  guestRestrictions: "Guest allergies & dietary restrictions",
  arrivalTime: "Arrival at venue",
  transportationNotes: "Transportation notes",
  internalNotes: "Internal notes",
  // Rich text, so History only says that it changed.
  eventNotes: "Notes",
  // The Notes card's Restore, with the time of the version.
  notesRestoredFrom: "Notes restored from",
  // A document made from the Documents menu.
  proposal: "Proposal",
  beo: "BEO",
  invoice: "Invoice",
  status: "Status",
  bookedAt: "Booked",
  archivedAt: "Archived",
  // A warning someone dismissed on the record.
  warningDismissed: "Warning dismissed",
  // Turning Internal on, and the sales records that archived.
  internal: "Internal event",
  salesRecordsArchived: "Sales records archived",
  // The Financials card.
  revenueCents: "Revenue",
  costLine: "Cost",
};
const actionLabels: Record<HistoryEntry["action"], string> = {
  create: "Created",
  update: "Changed",
  archive: "Archived",
  restore: "Restored",
};

// A stored value as a person reads it. People and contacts are stored by id,
// which means nothing on screen, so those only say that they changed.
function shown(field: string, value: unknown): ReactNode {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "notesRestoredFrom" && typeof value === "string") return formatBusinessDateTime(value);
  if (field === "revenueCents" && typeof value === "number") return formatCents(value);
  if (field === "status" && typeof value === "string") {
    // An older change may name a status the record had as a lead.
    const label = eventStatusDetailLabels[value as EventStatus];
    if (label) return <LabelT id="labels.event-status" value={value}>{label}</LabelT>;
    const leadLabel = pipelineLabels[value as PipelineStatus];
    return leadLabel ? <LabelT id="labels.pipeline-status" value={value}>{leadLabel}</LabelT> : value;
  }
  if (Array.isArray(value)) return value.length ? value.map((v) => (typeof v === "boolean" ? (v ? "Yes" : "No") : String(shown("", v)))).join(", ") : "—";
  if (typeof value === "object")
    return "name" in value ? String((value as { name: unknown }).name) : JSON.stringify(value);
  if (typeof value === "boolean")
    return value ? <T id="event-activity.event-history-section.yes">Yes</T> : <T id="event-activity.event-history-section.no">No</T>;
  return String(value);
}
const byId = (field: string) => field.endsWith("Id") || field.endsWith("Ids");
// Changes shown without their values: ids, and the rich-text notes.
const onlyChanged = (field: string) => byId(field) || field === "eventNotes";

// An event's preparation steps run on their own when it is booked. A
// step that failed shows here, with Retry for the Admin.
function FailedPreparationSteps({ eventId }: { eventId: string }) {
  const progress = useResource(["event-planning-progress", eventId], () => preparationApi.progress(eventId));
  const [error, setError] = useState("");
  const failed = progress.data?.steps.filter((step) => step.status === "failed") ?? [];
  if (!failed.length) return null;
  return (
    <div role="status" className="warning-message prep-failures">
      <ErrorText message={error} />
      <ul aria-label="Steps that failed">
        {failed.map((step) => (
          <li key={step.step}>
            <T id="event-activity.failed-preparation-steps.failed" values={{ step: step.label.charAt(0).toLowerCase() + step.label.slice(1) }}>{"Couldn't {step}."}</T>
            {step.detail && <small> {step.detail}</small>}
            {progress.data?.canRetry && (
              <Button variant="outline" onClick={() => void (async () => {
                setError("");
                try {
                  progress.replace(await preparationApi.retryStep(eventId, step.step));
                } catch (e) {
                  setError((e as Error).message);
                }
              })()}>
                <T id="event-activity.failed-preparation-steps.retry">Retry</T>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// An internal event's statuses read Scheduled, Done and Canceled.
function StatusName({ status, internal }: { status: EventStatus; internal?: boolean }) {
  return internal && isInternalStatus(status)
    ? <LabelT id="labels.internal-status" value={status}>{internalStatusLabels[status]}</LabelT>
    : <LabelT id="labels.event-status" value={status}>{eventStatusDetailLabels[status]}</LabelT>;
}

export function EventHistorySection({
  eventId,
  version,
  internal,
}: {
  eventId: string;
  internal?: boolean;
  // The event's updatedAt: an edit on the page loads the history again.
  version: string;
}) {
  const list = usePagedList(["event-history", eventId, version], (cursor) =>
    eventsApi.history(eventId, cursor),
  );
  const statuses = usePagedList(["event-status-history", eventId, version], (cursor) =>
    eventsApi.statusHistory(eventId, cursor),
  );
  if (list.error)
    return (
      <Section title={<T id="event-activity.event-history-section.history">History</T>}>
        <ErrorText message={list.error} />
      </Section>
    );
  if (!list.data) return <LoadingSkeleton />;
  return (
    <Section title={<T id="event-activity.event-history-section.history">History</T>}>
      <FailedPreparationSteps eventId={eventId} />
      <PageGrid pageKey="events.activity">
      {/* the status history, moved here from the removed Status card. */}
      <Block id="status-history" name="Status history" h={8}>
      <h3><T id="events.event-status-panel.status-history">Status history</T></h3>
      {statuses.error ? (
        <ErrorText message={statuses.error} />
      ) : (
        <ul aria-label="Status history" className="event-activity-list">
          {statuses.data?.map((entry) => (
            <li key={entry.id}>
              <strong>
                {entry.from
                  ? <><StatusName status={entry.from} internal={internal} /> → <StatusName status={entry.to} internal={internal} /></>
                  : <T id="events.event-status-panel.created-as" values={{ eventStatusDetailLabels: <StatusName status={entry.to} internal={internal} /> }}>{"Created as {eventStatusDetailLabels}"}</T>}
              </strong>{" "}
              <small>
                {stamp(entry.at)}
                {entry.manual ? "" : <T id="events.event-status-panel.automatic">{" · automatic"}</T>}
              </small>
              {entry.reason && <p>{entry.reason}</p>}
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={statuses} label={<T id="events.event-status-panel.show-older-changes">Show older changes</T>} />
      </Block>
      <Block id="history" name="Event history" h={16}>
      {list.data.length ? (
        <ul aria-label="Event history" className="event-activity-list">
          {list.data.map((entry) => {
            const changes = Object.entries(entry.changes);
            return (
              <li key={entry.id}>
                <strong><LabelT id="event-activity.action" value={entry.action}>{actionLabels[entry.action]}</LabelT></strong>{" "}
                <small>
                  {entry.actorName || (entry.actorId ? <T id="event-activity.event-history-section.someone">Someone</T> : <T id="event-activity.event-history-section.flowbase">Flowbase</T>)} ·{" "}
                  {stamp(entry.at)}
                </small>
                {entry.action === "update" && changes.length > 0 && (
                  <ul>
                    {changes.map(([field, change]) => (
                      <li key={field}>
                        {fieldLabels[field] ? <LabelT id="event-activity.field" value={field}>{fieldLabels[field]}</LabelT> : field}
                        {onlyChanged(field)
                          ? <T id="event-activity.event-history-section.changed">{" changed"}</T>
                          : field === "notesRestoredFrom"
                            ? <>: {shown(field, change.after)}</>
                            // A type given to an event that had none.
                            : field === "eventType" && !change.before && change.after
                              ? <T id="event-activity.event-history-section.set-to" values={{ value: shown(field, change.after) }}>{": set to {value}"}</T>
                              : <>: {shown(field, change.before)} → {shown(field, change.after)}</>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted"><T id="event-activity.event-history-section.no-changes-recorded-yet">No changes recorded yet.</T></p>
      )}
      <LoadMore list={list} label={<T id="event-activity.event-history-section.show-older-changes">Show older changes</T>} />
      </Block>
      </PageGrid>
    </Section>
  );
}
