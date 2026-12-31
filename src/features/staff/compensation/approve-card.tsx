import { useState } from "react";
import { Check, Pencil, Undo2 } from "lucide-react";
import { lineProblems, type EventHoursLine } from "../../../../shared/event-hours";
import type { ApprovalGroup, ApprovalRow, WaitingPerson } from "../../../../shared/hours-approvals";
import { hoursText, type HoursPosition } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { Button, confirmDialog, ErrorText, FormDrawer, RecordBubble, Section } from "../../../components/shared";
import { promptDialog } from "../../../components/shared/dialog";
import { TableScroll } from "../../../components/shared/table-scroll";
import { usePhone } from "../../../components/shared/use-phone";
import { approvalsApi } from "../../../services/compensation";
import { dayText, EventOf, NextDay, None, PersonOf, spanText, timeText } from "./parts";
import { changeLine, TimeFields } from "./time-fields";
import { TimeForm } from "./time-form";

// Approving other people's hours, at the top of Hours. Nothing here holds a rate
// or an amount: the server sends an approver none (shared/hours-approvals.ts).
type Work = {
  positions: readonly HoursPosition[];
  // Runs one change, then loads the list again.
  run: (work: () => Promise<unknown>) => void;
  edit: (row: ApprovalRow) => void;
  enter: (person: WaitingPerson) => void;
};

const APPROVE_AT_ONCE = 200;
export function ApproveCard({ team, groups, positions, onChanged }: {
  // The reader's own events, each with its table; else one table of everything
  // no captain can approve.
  team: boolean;
  groups: readonly ApprovalGroup[];
  positions: readonly HoursPosition[];
  onChanged: () => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<ApprovalRow | null>(null);
  const [entering, setEntering] = useState<WaitingPerson | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setSaving(true); setError("");
    try { await work(); } catch (e) { setError((e as Error).message); }
    setSaving(false);
    onChanged();
  };
  const work: Work = { positions, run: (each) => void run(each), edit: setEditing, enter: setEntering };
  const ids = groups.flatMap((group) => group.rows.map((row) => row.id));
  const approveAll = () => run(async () => {
    for (let at = 0; at < ids.length; at += APPROVE_AT_ONCE) await approvalsApi.approve(ids.slice(at, at + APPROVE_AT_ONCE));
  });
  const saved = () => { setEditing(null); setEntering(null); onChanged(); };
  return <Section title={team ? <T id="compensation.approve.team">Approve Your Team's Hours</T> : <T id="compensation.approve.title">Approve Hours</T>}
    action={ids.length > 0 ? <Button disabled={saving} onClick={() => void approveAll()}><Check size={16} aria-hidden="true" /><T id="compensation.approve-all">Approve All</T></Button> : undefined}>
    <ErrorText message={error} />
    <fieldset className="pay-events" disabled={saving}>
      {team
        ? groups.map((group) => <TeamEvent key={group.eventId} group={group} work={work} />)
        : <><Lines rows={groups.flatMap((group) => group.rows)} work={work} withEvent /><Waiting groups={groups} work={work} /></>}
    </fieldset>
    {editing && <TimeForm title={<T id="compensation.approve.edit" values={{ name: editing.name }}>{"Edit {name}'s Hours"}</T>} saveLabel={<T id="compensation.approve.save">Save and Approve</T>}
      note={<T id="compensation.approve.edit-note">Saving approves these hours, and the person is told what changed.</T>}
      start={editing} position={editing.position} positions={positions} dates={{ from: null, to: null }} onClose={() => setEditing(null)}
      onSave={async ({ date, start, end, positionId }) => { await approvalsApi.change(editing.id, { date, start, end, positionId }); saved(); }} />}
    {entering && <EnterHours person={entering} positions={positions} onClose={() => setEntering(null)} onSaved={saved} />}
  </Section>;
}

function TeamEvent({ group, work }: { group: ApprovalGroup; work: Work }) {
  return <div className="pay-event">
    <div className="pay-event__head">
      <RecordBubble kind="event" id={group.eventId!}>{group.eventTitle}</RecordBubble>
      <span className="pay-quiet">{group.date && dayText(group.date)} · <T id="compensation.approve.confirmed" values={{ confirmed: group.confirmed, team: group.team }}>{"{confirmed} of {team} confirmed"}</T></span>
    </div>
    {group.rows.length > 0 && <Lines rows={group.rows} work={work} />}
    <Waiting groups={[group]} work={work} />
  </div>;
}

// Who hasn't confirmed, whose hours the approver enters because they have no
// account, and who says they didn't work.
function Waiting({ groups, work }: { groups: readonly ApprovalGroup[]; work: Work }) {
  const people = groups.flatMap((group) => group.waiting.map((person) => ({ ...person, event: groups.length > 1 ? group.eventTitle : null })));
  const enter = people.filter((person) => person.canEnter);
  const names = (some: typeof people) => some.map((person) => (person.event ? `${person.name} (${person.event})` : person.name)).join(", ");
  const open = people.filter((person) => person.status === "open" && !person.canEnter);
  const away = people.filter((person) => person.status === "not_worked");
  if (!people.length) return null;
  return <div className="pay-waiting">
    {enter.map((person) => <p key={person.cardId}>
      <span>{names([person])} · <span className="pay-quiet"><T id="compensation.approve.no-account">No account, so you enter their hours</T></span></span>
      <Button variant="outline" onClick={() => work.enter(person)}><T id="compensation.approve.enter">Enter Hours</T></Button>
    </p>)}
    {open.length > 0 && <p><span><T id="compensation.approve.not-confirmed" values={{ names: names(open) }}>{"Not confirmed yet: {names}"}</T></span></p>}
    {away.length > 0 && <p><span><T id="compensation.approve.not-worked" values={{ names: names(away) }}>{"Didn't work this event: {names}"}</T></span></p>}
  </div>;
}

// A time, highlighted where it differs from the schedule.
function Worked({ time, planned }: { time: string; planned: string | undefined }) {
  const label = useCopy("compensation.approve.differs", "Not the Scheduled Time");
  return planned !== undefined && planned !== time ? <mark className="pay-differs" title={label}>{timeText(time)}</mark> : <>{timeText(time)}</>;
}
const In = ({ row }: { row: ApprovalRow }) => <Worked time={row.start} planned={row.scheduled?.start} />;
const Out = ({ row }: { row: ApprovalRow }) => <><Worked time={row.end} planned={row.scheduled?.end} />{row.nextDay && <NextDay />}</>;

// Edit, Send Back and Approve. In a wide table the first two are icons.
function Decide({ row, work, icons = false }: { row: ApprovalRow; work: Work; icons?: boolean }) {
  const values = { name: row.name, day: dayText(row.date) };
  const edit = useCopy("compensation.approve.edit-row", "Edit {name}, {day}", values);
  const back = useCopy("compensation.approve.send-back-row", "Send Back {name}, {day}", values);
  const approve = useCopy("compensation.approve.approve-row", "Approve {name}, {day}", values);
  const note = useCopy("compensation.send-back.note", "What to Fix");
  const sendBack = async () => {
    const text = await promptDialog({
      title: <T id="compensation.send-back.title" values={{ name: row.name }}>{"Send these hours back to {name}?"}</T>,
      body: `${dayText(row.date)}, ${spanText(row)}, ${row.position}`,
      confirmLabel: <T id="compensation.send-back">Send Back</T>,
      input: { label: note, ariaLabel: note, maxLength: 500, required: true },
    });
    if (text) work.run(() => approvalsApi.sendBack(row.id, text));
  };
  return <span className="pay-decide">
    {icons ? <>
      <Button variant="ghost" size="icon" aria-label={edit} title={edit} onClick={() => work.edit(row)}><Pencil size={16} aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" aria-label={back} title={back} onClick={() => void sendBack()}><Undo2 size={16} aria-hidden="true" /></Button>
    </> : <>
      <Button variant="outline" aria-label={edit} onClick={() => work.edit(row)}><T id="compensation.approve.edit-button">Edit</T></Button>
      <Button variant="outline" aria-label={back} onClick={() => void sendBack()}><T id="compensation.send-back">Send Back</T></Button>
    </>}
    <Button variant="outline" aria-label={approve} onClick={() => work.run(() => approvalsApi.approve([row.id]))}><T id="compensation.approve.approve">Approve</T></Button>
  </span>;
}

function Lines({ rows, work, withEvent = false }: { rows: readonly ApprovalRow[]; work: Work; withEvent?: boolean }) {
  const phone = usePhone();
  if (!rows.length) return null;
  if (phone) return <ul className="pay-rows">{rows.map((row) => <li key={row.id} data-row={row.id}>
    <span className="pay-rows__line"><PersonOf person={row} /><strong>{hoursText(row.hours)}</strong></span>
    <span className="pay-rows__line"><span>{withEvent && `${dayText(row.date)} · `}<In row={row} /> – <Out row={row} /></span></span>
    <span className="pay-rows__parts"><span>{row.position}</span>{withEvent && row.eventId && <EventOf row={row} />}
      {row.scheduled && <span className="pay-quiet"><T id="compensation.scheduled-times" values={{ times: spanText(row.scheduled) }}>{"Scheduled {times}"}</T></span>}</span>
    <Decide row={row} work={work} />
  </li>)}</ul>;
  return <TableScroll>
    <table className={withEvent ? "pay-table pay-table--approve" : "pay-table"}>
      <thead><tr>
        <th><T id="compensation.approve.name">Name</T></th>
        <th><T id="compensation.time.position">Position</T></th>
        {withEvent && <><th><T id="compensation.time.date">Date</T></th><th><T id="compensation.time.event">Event</T></th></>}
        <th><T id="compensation.approve.scheduled">Scheduled</T></th>
        <th><T id="compensation.time.in">In</T></th>
        <th><T id="compensation.time.out">Out</T></th>
        <th data-numeric="true"><T id="compensation.time.hours"># of Hrs</T></th>
        <th data-actions="true"><span className="sr-only"><T id="compensation.approve.actions">Decide</T></span></th>
      </tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} data-row={row.id}>
        <td><PersonOf person={row} /></td>
        <td data-position>{row.position}</td>
        {withEvent && <><td>{dayText(row.date)}</td><td><EventOf row={row} /></td></>}
        <td className="pay-quiet">{row.scheduled ? spanText(row.scheduled) : <None />}</td>
        <td><In row={row} /></td>
        <td><Out row={row} /></td>
        <td data-numeric="true"><strong>{hoursText(row.hours)}</strong></td>
        <td data-actions="true"><Decide row={row} work={work} icons={withEvent} /></td>
      </tr>)}</tbody>
    </table>
  </TableScroll>;
}

// The hours of someone without an account, from their card. They are approved as
// they are saved.
export function EnterHours({ person, positions, onClose, onSaved }: {
  person: Pick<WaitingPerson, "cardId" | "name" | "lines">; positions: readonly HoursPosition[]; onClose: () => void; onSaved: () => void;
}) {
  const [lines, setLines] = useState<EventHoursLine[]>(person.lines);
  const [error, setError] = useState("");
  const attempt = async (work: () => Promise<unknown>) => {
    setError("");
    try { await work(); onSaved(); } catch (e) { setError((e as Error).message); }
  };
  const save = () => {
    const [problem] = lineProblems(lines);
    return problem ? setError(problem.message) : attempt(() => approvalsApi.enter(person.cardId, lines));
  };
  const skip = async () => {
    const sure = await confirmDialog({
      title: <T id="compensation.enter.skip-title" values={{ name: person.name }}>{"{name} didn't work this event?"}</T>,
      confirmLabel: <T id="compensation.enter.skip">Didn't Work</T>,
    });
    if (sure) await attempt(() => approvalsApi.notWorked(person.cardId));
  };
  return <FormDrawer onClose={onClose} onSubmit={save} error={error} className="pay-form"
    title={<T id="compensation.enter.title" values={{ name: person.name }}>{"Enter {name}'s Hours"}</T>}
    description={<T id="compensation.enter.note">Saving approves these hours.</T>}
    saveLabel={<T id="compensation.approve.save">Save and Approve</T>} cancelLabel={<T id="compensation.cancel">Cancel</T>}
    footerNote={<Button type="button" variant="outline" onClick={() => void skip()}><T id="compensation.enter.skip">Didn't Work</T></Button>}>
    {lines.map((line, index) => <TimeFields key={index} name={`Position ${index + 1}`} value={{ ...line, eventId: null }} position={line.position} positions={positions}
      onChange={(change) => { setError(""); setLines((current) => changeLine(current, index, change, positions)); }} />)}
  </FormDrawer>;
}
