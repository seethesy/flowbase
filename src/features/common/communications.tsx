import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, CircleCheck, Mail, MessageSquare, Phone, StickyNote, Users, X } from "lucide-react";
import {
  communicationKindLabels,
  communicationKinds,
  followUpInterval,
  followUpOverdue,
  followUpStart,
  type Communication,
  type CommunicationKind,
} from "../../../shared/communications";
import {
  formatBusinessDateTime,
  formatBusinessInstant,
  formatBusinessTime,
  formatBusinessWeekdayDate,
  isBusinessTime,
} from "../../../shared/time";
import { communicationsApi, type CommunicationTarget } from "../../services/communications";
import { LoadMore, usePagedList } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { Button, LoadingSkeleton, Section, ErrorText } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { T, LabelT, useCopy } from "../../app/copy";
import "./communications.css";

const kindIcons = { call: Phone, email: Mail, text: MessageSquare, meeting: Users, note: StickyNote } as const;

// The salesperson a record's follow-ups go to.
export type FollowUpPerson = { id: string; name: string };

// The lead salesperson of a lead, client or event, or null when it has none.
export const followUpPerson = (record: {
  assignedSalespersonId: string | null;
  salespeople?: FollowUpPerson[];
}): FollowUpPerson | null =>
  record.assignedSalespersonId === null
    ? null
    : (record.salespeople?.find((person) => person.id === record.assignedSalespersonId) ??
      { id: record.assignedSalespersonId, name: "" });

// The current time, kept to the half minute: the form's starting time and the
// overdue marks follow the clock while the page stays open.
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export const useCommunications = (target: CommunicationTarget) =>
  usePagedList(["communications", ...Object.entries(target)[0]], (cursor) => communicationsApi.list(target, cursor));

// The communication log of a lead, client or event: a form to log a call,
// email, text, meeting or note, always open for whoever may log, and under it
// the entries newest first. A lead and its event share one log: an entry logged on
// either is on both. A next follow-up makes a task for `salesperson`, or for the
// person logging when the record has none.
export function CommunicationLog({ target, salesperson }: { target: CommunicationTarget; salesperson: FollowUpPerson | null }) {
  const { can } = usePermissions();
  const now = useClock();
  const entries = useCommunications(target);
  return (
    <Section title={<T id="communications.communication-log.communication-log">Communication Log</T>}>
      {can("clients.write") && <LogForm target={target} salesperson={salesperson} now={now} onLogged={() => entries.reload()} />}
      {entries.error ? (
        <ErrorText message={entries.error} />
      ) : !entries.data ? (
        <LoadingSkeleton />
      ) : entries.data.length === 0 ? (
        <p className="muted communication-log-empty"><T id="communications.communication-log.nothing-logged-yet">Nothing logged yet.</T></p>
      ) : (
        <>
          <ul className="communication-log">
            {entries.data.map((entry) => <LogEntry key={entry.id} entry={entry} now={now} />)}
          </ul>
          <LoadMore list={entries} label={<T id="communications.communication-log.load-more-entries">Load more entries</T>} />
        </>
      )}
    </Section>
  );
}

function LogForm({ target, salesperson, now, onLogged }: {
  target: CommunicationTarget;
  salesperson: FollowUpPerson | null;
  now: Date;
  onLogged: () => void;
}) {
  const { actor } = usePermissions();
  const dateId = useId();
  const [kind, setKind] = useState<CommunicationKind>("call");
  const [summary, setSummary] = useState("");
  // Null while untouched, so it keeps following the clock.
  const [chosen, setChosen] = useState<{ date: string; time: string } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const logged = useRef(false);
  const formName = useCopy("communications.communication-log.form", "Log Conversation");
  const kindName = useCopy("communications.communication-log.kind", "Kind");
  const summaryName = useCopy("communications.communication-log.summary-field", "Summary");
  const summaryHint = useCopy("communications.communication-log.summary-hint", "What was said?");
  const timeName = useCopy("communications.communication-log.time-field", "Follow-up time");
  const clearName = useCopy("communications.communication-log.no-follow-up", "No Follow-Up");
  const { date, time } = chosen ?? followUpStart(now);
  const submit = async () => {
    if (!summary.trim()) return setError("Enter a summary.");
    if (date && !time) return setError("Choose a time for the follow-up.");
    setSaving(true);
    setError("");
    try {
      await communicationsApi.log({
        ...target,
        kind,
        summary,
        followUpDate: date || null,
        ...(date && { followUpTime: time }),
      });
      setSummary("");
      setChosen(null);
      setKind("call");
      onLogged();
      // Saving turned the button off, which took the keyboard's place with it.
      logged.current = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  useEffect(() => {
    if (saving || !logged.current) return;
    logged.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || box.current?.form?.contains(at)) box.current?.focus({ preventScroll: true });
  }, [saving]);
  const mine = salesperson === null || salesperson.id === actor?.userId;
  const due = `${formatBusinessWeekdayDate(date)} at ${formatBusinessTime(time)}`;
  return (
    <form
      className="communication-form"
      aria-label={formName}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <ErrorText message={error} />
      <div className="communication-form-kinds">
        <SegmentedControl quiet label={kindName} value={kind} onChange={setKind}
          options={communicationKinds.map((value) => {
            const Icon = kindIcons[value];
            return { value, label: communicationKindLabels[value], icon: <Icon size={14} /> };
          })} />
      </div>
      <textarea ref={box} rows={3} aria-label={summaryName} placeholder={summaryHint} value={summary}
        onChange={(e) => { setSummary(e.target.value); setError(""); }} />
      <div className="communication-form-row">
        <div className="communication-form-when">
          <div className="communication-form-field">
            <div className="communication-form-label">
              <label className="communication-form-name" htmlFor={dateId}><T id="communications.communication-log.next-follow-up">Next Follow-Up</T></label>
              {date && <Button variant="ghost" size="icon" type="button" aria-label={clearName} title={clearName}
                onClick={() => setChosen({ date: "", time })}>
                <X size={14} aria-hidden />
              </Button>}
            </div>
            <input id={dateId} type="date" value={date} onChange={(e) => setChosen({ date: e.target.value, time })} />
          </div>
          <div className="communication-form-field">
            <div className="communication-form-label">
              <span className="communication-form-name" aria-hidden="true"><T id="communications.communication-log.time">Time</T></span>
            </div>
            {/* Without a date the time is off, and an unfinished one is dropped. */}
            <TimeInput key={date ? "on" : "off"} required aria-label={timeName} interval={followUpInterval} disabled={!date} value={time}
              onChange={(e) => setChosen({ date, time: e.target.value })} />
          </div>
        </div>
        <Button type="submit" disabled={saving}>
          <T id="communications.communication-log.log-conversation">Log Conversation</T>
        </Button>
      </div>
      <p className="communication-form-outcome" aria-live="polite">
        {!date || !time ? <T id="communications.communication-log.outcome.none">No follow-up task will be made.</T>
          : !isBusinessTime(date, time) ? <T id="communications.communication-log.outcome.skipped">The clocks skip that time on that day. Choose another time.</T>
          : mine ? <T id="communications.communication-log.outcome.you" values={{ due }}>{"You get a follow-up task due {due}."}</T>
          : salesperson.name ? <T id="communications.communication-log.outcome.person" values={{ name: salesperson.name, due }}>{"{name} gets a follow-up task due {due}."}</T>
          : <T id="communications.communication-log.outcome.salesperson" values={{ due }}>{"The salesperson gets a follow-up task due {due}."}</T>}
      </p>
    </form>
  );
}

function LogEntry({ entry, now }: { entry: Communication; now: Date }) {
  const Icon = kindIcons[entry.kind];
  return (
    <li>
      <span className="communication-log-icon" data-kind={entry.kind} aria-hidden="true"><Icon size={15} /></span>
      <div className="communication-log-entry">
        <p className="communication-log-head">
          <strong><LabelT id="labels.communication-kind" value={entry.kind}>{communicationKindLabels[entry.kind]}</LabelT></strong>
          <small>
            {formatBusinessDateTime(entry.occurredAt)}
            {entry.loggedByName ? ` · ${entry.loggedByName}` : ""}
          </small>
        </p>
        <p className="communication-log-summary">{entry.summary}</p>
        <FollowUpLine entry={entry} now={now} />
      </div>
    </li>
  );
}

// The entry's follow-up as its task stands: due (or overdue) with who has it, or
// done with who finished it.
function FollowUpLine({ entry, now }: { entry: Communication; now: Date }) {
  const { followUp } = entry;
  if (!followUp) return null;
  const overdue = followUpOverdue(followUp, now);
  const facts = (...parts: ReactNode[]) => parts.filter(Boolean).join(" · ");
  return (
    <div className="communication-follow-up" data-state={followUp.state}>
      {followUp.state === "done" ? <CircleCheck size={15} aria-hidden /> : <CalendarClock size={15} aria-hidden />}
      <div>
        <span>
          <strong>{followUp.state === "done"
            ? <T id="communications.communication-log.follow-up.done">Follow-Up Done</T>
            : <T id="communications.communication-log.follow-up.due">Follow-Up Due</T>}</strong>{" "}
          {followUp.state === "done"
            ? facts(formatBusinessWeekdayDate(followUp.doneAt), followUp.doneBy)
            : facts(formatBusinessWeekdayDate(followUp.dueAt), followUp.dueHasTime && formatBusinessInstant(followUp.dueAt), followUp.people.join(", "))}
        </span>
        {overdue && <span className="badge error"><T id="communications.communication-log.overdue">Overdue</T></span>}
        {followUp.taskId && <Link to={`/tasks/${followUp.taskId}`}><T id="communications.communication-log.view-task">View Task</T></Link>}
      </div>
    </div>
  );
}
