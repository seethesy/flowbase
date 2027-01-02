import { useState, type ReactNode } from "react";
import { UserRound, Zap } from "lucide-react";
import { eventStatusSchema } from "../../../shared/core-records";
import { eventActivityFilters, type EventActivity, type EventActivityFilter } from "../../../shared/event-activity";
import { deletedRowsField, eventTabLabels, eventTabs, tabField, type EventTab } from "../../../shared/event-tabs";
import { shiftKindLabels, type ShiftKind } from "../../../shared/event-staff";
import { formatCents, paymentMethodLabels, scheduleKindLabels, type PaymentMethod, type ScheduleKind } from "../../../shared/payments";
import { pipelineLabels, type PipelineStatus } from "../../../shared/pipeline";
import { addLocalDays, businessToday, formatBusinessDate, formatBusinessDateTime, formatBusinessInstant, formatBusinessTime, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { joined, LabelT, Plural, T, useCopy } from "../../app/copy";
import { LoadMore, usePagedList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { PersonAvatar } from "../../components/shared/person-avatar";
import { Dialog } from "../../components/shared/dialog";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { EventStatusName } from "../../components/ui/status-pill";
import { eventsApi } from "../../services/core";
import { preparationApi } from "../../services/preparation";
import { FileChangeText } from "../common/file-change";
import "./event-history.css";

// The event's History (More › History): a dialog with every change to the
// event, its menu, its staffing, its timeline, its payments and its files,
// grouped by day.

// Field names as the event's own screens label them.
const fieldLabels: Record<string, string> = {
  title: "Name",
  date: "Date",
  startTime: "Start Time",
  endTime: "End Time",
  client: "Client",
  pocContactId: "Point of Contact",
  venue: "Venue",
  address: "Address",
  areas: "Areas",
  eventType: "Event Type",
  serviceType: "Service Type",
  foodServiceStyle: "Food Service Style",
  guestCount: "Guests",
  servingsCount: "Servings",
  assignedSalespersonId: "Salesperson",
  salespeople: "Salespeople",
  productionLeadId: "Production Lead",
  assistantLeadIds: "Assistant Leads",
  dressCode: "Dress Code",
  timeNote: "Time Note",
  // The Guest restrictions card.
  guestAllergies: "Guest Allergies",
  guestDietary: "Guest Dietary Needs",
  guestDetail: "Detail for the Kitchen",
  noRestrictionsReported: "No guest restrictions reported",
  // Fields only older entries hold.
  guestRestrictions: "Guest Allergies & Dietary Restrictions",
  arrivalTime: "Arrival At Venue",
  transportationNotes: "Transportation Notes",
  internalNotes: "Internal Notes",
  eventNotes: "Notes",
  // The Notes card's Restore, with the time of the version.
  notesRestoredFrom: "Notes Restored From",
  paymentMethod: "Payment Method",
  status: "Status",
  bookedAt: "Booked",
  archivedAt: "Archived",
  dateTbd: "Date to Be Decided",
  marketing: "Marketing",
  posterAttachmentId: "Poster",
  rentalRequests: "Rental Requests",
  // A warning someone dismissed on the record.
  warningDismissed: "Warning Dismissed",
  // Turning Internal on, and the sales records that archived.
  internal: "Internal Event",
  salesRecordsArchived: "Sales Records Archived",
  // The Financials card.
  revenueCents: "Revenue",
  costLine: "Cost",
  costsComplete: "Costs Complete",
  // Each time the invoice went to the client, and where.
  invoiceSent: "Invoice Sent",
  // A menu item.
  recipe: "Menu Item",
  course: "Course",
  plannedQuantity: "Quantity",
  pieces: "Pieces",
  notes: "Notes",
  display: "Display",
  progress: "Prep",
  people: "Assigned to",
  // Staffing.
  staffingNotes: "Staffing Notes",
  staffingPhases: "Phases",
  position: "Position",
  department: "Department",
  timeText: "Shift",
  note: "Note",
  kind: "Type",
  startsAt: "Start",
  endsAt: "End",
  activities: "Activities",
  // The timeline.
  activity: "Activity",
  who: "Who",
  where: "Where",
  // Payments.
  label: "Label",
  amountCents: "Amount",
  dueDate: "Due Date",
  method: "Method",
  receivedOn: "Date Received",
  reference: "Reference",
  // The Kitchen BEO, changed by hand.
  foodReadyBy: "Food Ready By",
  amount: "Quantity",
  name: "Name",
  kitchenNote: "Kitchen Note",
  tags: "Tags",
  courseName: "Course Name",
  courseTime: "Course Time",
  courseStyle: "Service Style",
  drinkAmount: "Quantity",
  kitchenBeoNotes: "Notes",
};
// Changes shown without their values: ids, and long text.
const wordless = new Set(["eventNotes", "staffingNotes", "staffingPhases", "activities", "notes", "internalNotes", "transportationNotes", "who", "kitchenNote", "kitchenBeoNotes"]);
const onlyChanged = (field: string) => /Ids?$/.test(field) || wordless.has(field);
const blank = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);

// A stored value as a person reads it, or null when it has no short form.
function shown(field: string, value: unknown): ReactNode {
  if (blank(value)) return null;
  if (typeof value === "number") return field.endsWith("Cents") ? formatCents(value) : String(value);
  if (typeof value === "boolean")
    return value ? <T id="event-history.yes">Yes</T> : <T id="event-history.no">No</T>;
  if (Array.isArray(value)) {
    const names = value.map((each) => (each && typeof each === "object" && "name" in each ? String(each.name) : typeof each === "string" ? each : ""));
    return names.every(Boolean) ? names.join(", ") : null;
  }
  if (typeof value === "object") return "name" in value! && value.name ? String(value.name) : null;
  const text = String(value);
  switch (field) {
    case "status": {
      const status = eventStatusSchema.safeParse(text);
      if (status.success) return <EventStatusName status={status.data} />;
      // An older change may name a status the record had as a lead.
      const label = pipelineLabels[text as PipelineStatus];
      return label ? <LabelT id="labels.pipeline-status" value={text}>{label}</LabelT> : text;
    }
    case "paymentMethod":
    case "method": {
      const label = paymentMethodLabels[text as PaymentMethod];
      return label ? <LabelT id="labels.payment-method" value={text}>{label}</LabelT> : text;
    }
    case "date":
    case "dueDate":
    case "receivedOn":
      return formatBusinessDate(text);
    case "startTime":
    case "endTime":
    case "arrivalTime":
    case "foodReadyBy":
    case "courseTime":
      return formatBusinessTime(text);
    case "startsAt":
    case "endsAt":
    case "bookedAt":
    case "archivedAt":
    case "notesRestoredFrom":
      return formatBusinessDateTime(text);
    default:
      return text;
  }
}

const bold = (value: ReactNode) => <strong>{value}</strong>;

// A tab of the Menu or Pull List card: added, removed, or its rows deleted when
// the event became Finished.
const tabChanges = new Map(eventTabs.flatMap((tab): [string, { tab: EventTab; deleted: boolean }][] =>
  [[tabField(tab), { tab, deleted: false }], [deletedRowsField(tab), { tab, deleted: true }]]));

// One field's change in plain words: "changed Guests from 100 to 120". `of` names
// the row it is of, when the entry holds changes of several.
function change(field: string, { before, after }: { before: unknown; after: unknown }, of = ""): ReactNode {
  const tabChange = tabChanges.get(field);
  if (tabChange) {
    const tab = bold(<LabelT id="labels.event-tab" value={tabChange.tab}>{eventTabLabels[tabChange.tab]}</LabelT>);
    if (tabChange.deleted) return <Plural id="event-history.deleted-tab-rows" count={Number(after)} values={{ tab }}
      one="deleted {count} row of the removed {tab} tab" other="deleted {count} rows of the removed {tab} tab" />;
    return after
      ? <T id="event-history.added-tab" values={{ tab }}>{"added the {tab} tab"}</T>
      : <T id="event-history.removed-tab" values={{ tab }}>{"removed the {tab} tab"}</T>;
  }
  // A document the app or a person made for the event.
  if (blank(before) && !blank(after)) {
    if (field === "proposal") return <T id="event-history.created-proposal">created a proposal</T>;
    if (field === "beo") return <T id="event-history.created-beo">created the BEO</T>;
    if (field === "invoice") return <T id="event-history.created-invoice">created the invoice</T>;
    if (field === "archivedAt") return <T id="event-history.archived">archived the event</T>;
  }
  if (field === "archivedAt" && blank(after)) return <T id="event-history.restored">restored the event</T>;
  const label = bold(fieldLabels[field] ? <LabelT id="event-activity.field" value={field}>{fieldLabels[field]}</LabelT> : field);
  const name = of ? <T id="event-history.field-of" values={{ field: label, name: bold(of) }}>{"{field} of {name}"}</T> : label;
  const from = shown(field, before);
  const to = shown(field, after);
  if (onlyChanged(field) || (!blank(before) && from === null) || (!blank(after) && to === null))
    return <T id="event-history.changed" values={{ field: name }}>{"changed {field}"}</T>;
  if (from === null) return <T id="event-history.set" values={{ field: name, after: bold(to) }}>{"set {field} to {after}"}</T>;
  if (to === null) return <T id="event-history.cleared" values={{ field: name, before: bold(from) }}>{"cleared {field}, which was {before}"}</T>;
  return <T id="event-history.changed-from-to" values={{ field: name, before: bold(from), after: bold(to) }}>{"changed {field} from {before} to {after}"}</T>;
}

// One change of a Kitchen BEO: its key is what changed and the name of the dish,
// drink or course ("amount:Short Rib", kitchenBeoHistory in
// shared/kitchen-beo-edits.ts).
function kitchenBeoChange(key: string, each: { before: unknown; after: unknown }): ReactNode {
  const at = key.indexOf(":");
  const field = key.slice(0, at);
  const of = key.slice(at + 1);
  const name = bold(of);
  switch (field) {
    case "added": return <T id="event-history.kitchen-beo-added" values={{ name }}>{"added {name}"}</T>;
    case "removed": return <T id="event-history.kitchen-beo-removed" values={{ name }}>{"removed {name}"}</T>;
    case "hidden": return each.after
      ? <T id="event-history.kitchen-beo-hid" values={{ name }}>{"hid {name}"}</T>
      : <T id="event-history.kitchen-beo-showed" values={{ name }}>{"showed {name} again"}</T>;
    case "courseOrder": return <T id="event-history.kitchen-beo-course-order">changed the order of the courses</T>;
    case "lineOrder": return of
      ? <T id="event-history.kitchen-beo-line-order" values={{ name }}>{"changed the order of {name}"}</T>
      : <T id="event-history.kitchen-beo-menu-order">changed the order of the dishes</T>;
    default: return change(field, each, of);
  }
}

// The person on a role: assigned, taken off or swapped.
function personChange(role: ReactNode, { before, after }: { before: unknown; after: unknown }): ReactNode {
  const from = blank(before) ? null : bold(String(before));
  const to = blank(after) ? null : bold(String(after));
  if (from && to) return <T id="event-history.swapped-person" values={{ role, before: from, after: to }}>{"changed {role} from {before} to {after}"}</T>;
  if (to) return <T id="event-history.assigned-person" values={{ role, person: to }}>{"assigned {person} to {role}"}</T>;
  if (from) return <T id="event-history.unassigned-person" values={{ role, person: from }}>{"took {person} off {role}"}</T>;
  return <T id="event-history.changed" values={{ field: role }}>{"changed {field}"}</T>;
}

function subjectOf(entry: EventActivity): ReactNode {
  if (entry.record === "shift") {
    const label = shiftKindLabels[entry.subject as ShiftKind];
    return bold(label ? <LabelT id="labels.shift-kind" value={entry.subject}>{label}</LabelT> : entry.subject);
  }
  if (entry.record === "scheduled_payment") {
    const label = scheduleKindLabels[entry.subject as ScheduleKind];
    return bold(label ? <LabelT id="labels.schedule-kind" value={entry.subject}>{label}</LabelT> : entry.subject);
  }
  return bold(entry.subject);
}

// What happened, in plain words, after the name of who did it.
export function EventChange({ entry }: { entry: EventActivity }) {
  if (entry.file) return <FileChangeText file={entry.file} />;
  const subject = subjectOf(entry);
  const amount = bold(entry.amountCents === null ? "" : formatCents(entry.amountCents));
  const removed = entry.action === "archive" || (entry.record === "dish" && entry.changes.removed?.after === true);
  const restored = entry.action === "restore" || (entry.record === "dish" && entry.changes.removed?.before === true);
  if (entry.record === "event") {
    if (entry.action === "create")
      return blank(entry.changes.status?.after)
        ? <T id="event-history.created">created the event</T>
        : <T id="event-history.created-as" values={{ status: bold(shown("status", entry.changes.status.after)) }}>{"created the event as {status}"}</T>;
    if (removed) return <T id="event-history.archived">archived the event</T>;
    if (restored) return <T id="event-history.restored">restored the event</T>;
  }
  if (entry.action === "create") {
    if (entry.record === "dish") return <T id="event-history.added-dish" values={{ name: subject }}>{"added {name} to the menu"}</T>;
    if (entry.record === "payment") return <T id="event-history.recorded-payment" values={{ amount }}>{"recorded a payment of {amount}"}</T>;
    if (entry.record === "scheduled_payment") return <T id="event-history.scheduled-payment" values={{ amount, name: subject }}>{"scheduled {name}, {amount}"}</T>;
    if (entry.record === "shift") return <T id="event-history.added-day" values={{ name: subject }}>{"added the staffing day {name}"}</T>;
    if (entry.record === "timeline") return <T id="event-history.added-timeline-entry" values={{ name: subject }}>{"added {name} to the timeline"}</T>;
    return <T id="event-history.added-position" values={{ name: subject }}>{"added a {name} position"}</T>;
  }
  if (removed) {
    if (entry.record === "dish") return <T id="event-history.removed-dish" values={{ name: subject }}>{"removed {name} from the menu"}</T>;
    if (entry.record === "payment") return <T id="event-history.removed-payment" values={{ amount }}>{"removed a payment of {amount}"}</T>;
    if (entry.record === "scheduled_payment") return <T id="event-history.removed-scheduled-payment" values={{ amount, name: subject }}>{"removed the scheduled payment {name}, {amount}"}</T>;
    if (entry.record === "shift") return <T id="event-history.removed-day" values={{ name: subject }}>{"removed the staffing day {name}"}</T>;
    if (entry.record === "timeline") return <T id="event-history.removed-timeline-entry" values={{ name: subject }}>{"removed {name} from the timeline"}</T>;
    return <T id="event-history.removed-position" values={{ name: subject }}>{"removed a {name} position"}</T>;
  }
  if (restored) return <T id="event-history.put-back" values={{ name: subject }}>{"put {name} back"}</T>;
  if (entry.record === "kitchen_beo") {
    const parts = Object.entries(entry.changes).map(([key, each]) => kitchenBeoChange(key, each));
    return <T id="event-history.on" values={{ change: joined(parts, ", "), name: bold(<T id="event-history.kitchen-beo">Kitchen BEO</T>) }}>{"{change} on {name}"}</T>;
  }
  const { person, ...fields } = entry.changes;
  const parts = Object.entries(fields).map(([field, each]) => change(field, each));
  const own = entry.record === "event" || entry.record === "status";
  const rest = parts.length ? joined(parts, ", ") : null;
  const named = rest && !own
    ? <T id="event-history.on" values={{ change: rest, name: entry.record === "payment" ? <T id="event-history.a-payment" values={{ amount }}>{"a payment of {amount}"}</T> : subject }}>{"{change} on {name}"}</T>
    : rest;
  return <>{joined([person && personChange(subject, person), named], ", ")}</>;
}

// The entries under their day's heading, in the order they came (newest first).
export function groupByDay<T extends { at: string }>(entries: readonly T[]): { date: string; entries: T[] }[] {
  const days: { date: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const { date } = utcToBusinessTime(new Date(entry.at));
    const last = days.at(-1);
    if (last?.date === date) last.entries.push(entry);
    else days.push({ date, entries: [entry] });
  }
  return days;
}

export function DayName({ date, today = businessToday() }: { date: string; today?: string }) {
  if (date === today) return <T id="event-history.today">Today</T>;
  if (date === addLocalDays(today, -1)) return <T id="event-history.yesterday">Yesterday</T>;
  return <>{formatBusinessWeekdayDate(date)}</>;
}

export function EventHistoryEntry({ entry }: { entry: EventActivity }) {
  const who = entry.automatic
    ? <T id="event-history.flowbase">{"{crmName}"}</T>
    : entry.actorName || <T id="event-history.someone">Someone</T>;
  return (
    <li className="event-history-entry">
      <PersonAvatar id={entry.automatic ? null : entry.actorId} name={entry.actorName ?? ""}>
        {entry.automatic ? <Zap size={14} /> : entry.actorName ? undefined : <UserRound size={14} />}
      </PersonAvatar>
      <div className="event-history-text">
        <span className="event-history-who">{who}</span>{" "}
        <EventChange entry={entry} />
        {entry.automatic && <span className="event-history-automatic"><T id="event-history.automatic">{" · Automatic"}</T></span>}
        {entry.reason && <p>{entry.reason}</p>}
      </div>
      <time dateTime={entry.at}>{formatBusinessInstant(entry.at)}</time>
    </li>
  );
}

// An event's preparation steps run on their own when it is booked. A step that
// failed shows above the list, with Retry for the Admin.
function FailedPreparationSteps({ eventId }: { eventId: string }) {
  const progress = useResource(["event-planning-progress", eventId], () => preparationApi.progress(eventId));
  const [error, setError] = useState("");
  const failed = progress.data?.steps.filter((step) => step.status === "failed") ?? [];
  if (!failed.length) return null;
  return (
    <div role="status" className="warning-message prep-failures">
      <ErrorText message={error} />
      <ul aria-label="Steps That Failed">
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

function HistoryList({ eventId }: { eventId: string }) {
  const [filter, setFilter] = useState<EventActivityFilter>("all");
  const list = usePagedList(["event-activity", eventId, filter], (cursor) => eventsApi.activity(eventId, filter, cursor));
  const names: Record<EventActivityFilter, string> = {
    all: useCopy("event-history.filter-all", "All"),
    details: useCopy("event-history.filter-details", "Details"),
    menu: useCopy("event-history.filter-menu", "Menu"),
    staffing: useCopy("event-history.filter-staffing", "Staffing"),
    payments: useCopy("event-history.filter-payments", "Payments"),
    files: useCopy("event-history.filter-files", "Files"),
  };
  const filterLabel = useCopy("event-history.filter", "Show Changes to");
  return (
    <>
      <div className="event-history-filter">
        <SegmentedControl quiet label={filterLabel} value={filter} onChange={setFilter}
          options={eventActivityFilters.map((value) => ({ value, label: names[value] }))} />
      </div>
      {/* The list scrolls; the filter and Close stay in place. */}
      <div className="event-history-days" tabIndex={0} role="region" aria-label="Changes" aria-busy={list.refreshing || undefined}>
        <FailedPreparationSteps eventId={eventId} />
        <ErrorText message={list.error} />
        {!list.data ? !list.error && <LoadingSkeleton />
          : !list.data.length ? <p className="muted"><T id="event-history.empty">No changes recorded yet.</T></p>
          : groupByDay(list.data).map((day) => (
            <section key={day.date} className="event-history-day">
              <h3><DayName date={day.date} /></h3>
              <ul>{day.entries.map((entry) => <EventHistoryEntry key={entry.id} entry={entry} />)}</ul>
            </section>
          ))}
        <LoadMore list={list} label={<T id="event-history.show-older">Show Older</T>} />
      </div>
    </>
  );
}

export function EventHistoryDialog({ eventId, open, onClose }: { eventId: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} size="lg" className="event-history" title={<T id="event-history.title">History</T>}
      actions={<Button variant="outline" onClick={onClose}><T id="event-history.close">Close</T></Button>}>
      <HistoryList eventId={eventId} />
    </Dialog>
  );
}
