import type { ReactNode } from "react";
import type { HistoryEntry } from "../../../shared/audit";
import { leadStatusLabels, type LeadStatus } from "../../../shared/leads";
import { formatCents } from "../../../shared/payments";
import { formatBusinessDateTime } from "../../../shared/time";
import { LabelT, T } from "../../app/copy";
import { LoadMore, usePagedList } from "../../app/paging";
import { ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { leadsApi } from "../../services/leads";
import "./lead-history.css";

// The lead page's History card: the lead's status changes (who or what moved
// it, when and why) and its change history, newest first, for anyone who can
// open the lead.

const stamp = formatBusinessDateTime;

// Field names as the lead page labels them.
const fieldLabels: Record<string, string> = {
  receivedAt: "Received",
  channel: "Channel",
  source: "Source",
  sourceLeadId: "Source lead",
  sourceLeadUrl: "Source lead link",
  purchased: "Purchased",
  name: "Name",
  email: "Email",
  phone: "Phone",
  eventName: "Event name",
  eventDate: "Requested date",
  startTime: "Start time",
  endTime: "End time",
  guestCount: "Guests",
  location: "Location",
  venueId: "Venue",
  company: "Company",
  eventType: "Event type",
  budget: "Budget",
  message: "Client notes",
  foodServiceStyle: "Service style",
  socialHandle: "Handle",
  status: "Status",
  lostCategory: "Lost reason",
  lostCompetitor: "Competitor",
  lostBudgetCents: "Budget when lost",
  lostReason: "Lost note",
  firstRespondedAt: "First response",
  salespeople: "Salespeople",
  assignedSalespersonId: "Salesperson",
  clientId: "Client",
  mergedIntoLeadId: "Merged into",
  archivedAt: "Archived",
  notes: "Notes",
  // A warning someone dismissed on the lead.
  warningDismissed: "Warning dismissed",
};
const actionLabels: Record<HistoryEntry["action"], string> = {
  create: "Created",
  update: "Changed",
  archive: "Archived",
  restore: "Restored",
};

const StatusName = ({ status }: { status: LeadStatus }) =>
  <LabelT id="labels.pipeline-status" value={status}>{leadStatusLabels[status]}</LabelT>;

// A stored value as a person reads it. People, clients and venues are stored
// by id, which means nothing on screen, so those only say that they changed.
function shown(field: string, value: unknown): ReactNode {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "lostBudgetCents") return formatCents(Number(value));
  if (field === "status" && typeof value === "string" && value in leadStatusLabels) return <StatusName status={value as LeadStatus} />;
  if ((field === "receivedAt" || field === "firstRespondedAt" || field === "archivedAt") && typeof value === "string") return stamp(value);
  if (Array.isArray(value)) return value.length ? value.map((each) => String(each)).join(", ") : "—";
  if (typeof value === "object") return "name" in value ? String((value as { name: unknown }).name) : JSON.stringify(value);
  if (typeof value === "boolean") return value ? <T id="lead-detail.history.yes">Yes</T> : <T id="lead-detail.history.no">No</T>;
  return String(value);
}
// Changes shown without their values: ids, and the rich-text notes.
const onlyChanged = (field: string) => field.endsWith("Id") || field.endsWith("Ids") || field === "notes";

export function LeadHistorySection({ leadId, version }: {
  leadId: string;
  // The lead's updatedAt and status: a change on the page loads the history again.
  version: string;
}) {
  const statuses = usePagedList(["lead-status-changes", leadId, version], (cursor) => leadsApi.statusChanges(leadId, cursor));
  const list = usePagedList(["lead-history", leadId, version], (cursor) => leadsApi.history(leadId, cursor));
  const title = <T id="lead-detail.history.title">History</T>;
  if (list.error) return <Section title={title}><ErrorText message={list.error} /></Section>;
  if (!list.data) return <LoadingSkeleton />;
  return (
    <Section title={title}>
      <h3><T id="lead-detail.history.status-history">Status history</T></h3>
      {statuses.error ? (
        <ErrorText message={statuses.error} />
      ) : (
        <ul aria-label="Status history" className="lead-history-list">
          {statuses.data?.map((entry) => (
            <li key={entry.id}>
              <strong>
                {entry.from
                  ? <><StatusName status={entry.from} /> → <StatusName status={entry.to} /></>
                  : <T id="lead-detail.history.arrived-as" values={{ status: <StatusName status={entry.to} /> }}>{"Arrived as {status}"}</T>}
              </strong>{" "}
              <small>
                {stamp(entry.at)}
                {entry.manual ? "" : <T id="lead-detail.history.automatic">{" · automatic"}</T>}
              </small>
              {entry.reason && <p>{entry.reason}</p>}
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={statuses} label={<T id="lead-detail.history.older-status-changes">Show older status changes</T>} />
      <h3><T id="lead-detail.history.changes">Changes</T></h3>
      {list.data.length ? (
        <ul aria-label="Lead history" className="lead-history-list">
          {list.data.map((entry) => {
            // The names say more than the lead salesperson's own column.
            const changes = Object.entries(entry.changes).filter(([field]) => field !== "assignedSalespersonId" || !entry.changes.salespeople);
            return (
              <li key={entry.id}>
                <strong><LabelT id="lead-detail.history.action" value={entry.action}>{actionLabels[entry.action]}</LabelT></strong>{" "}
                <small>
                  {entry.actorName || (entry.actorId ? <T id="lead-detail.history.someone">Someone</T> : <T id="lead-detail.history.flowbase">{"{crmName}"}</T>)} ·{" "}
                  {stamp(entry.at)}
                </small>
                {entry.action === "update" && changes.length > 0 && (
                  <ul>
                    {changes.map(([field, change]) => (
                      <li key={field}>
                        {fieldLabels[field] ? <LabelT id="lead-detail.history.field" value={field}>{fieldLabels[field]}</LabelT> : field}
                        {onlyChanged(field)
                          ? <T id="lead-detail.history.changed">{" changed"}</T>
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
        <p className="muted"><T id="lead-detail.history.none">No changes recorded yet.</T></p>
      )}
      <LoadMore list={list} label={<T id="lead-detail.history.older-changes">Show older changes</T>} />
    </Section>
  );
}
