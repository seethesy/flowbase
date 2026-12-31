import { useEffect, useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import type { MyHours } from "../../../../shared/compensation";
import { lineProblems, MAX_CARD_LINES, type EventHoursCard, type EventHoursLine } from "../../../../shared/event-hours";
import { rateOnDay } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { Button, confirmDialog, ErrorText, RecordBubble, Section } from "../../../components/shared";
import { focusInvalidTime } from "../../../components/shared/time-input";
import { hoursApi } from "../../../services/compensation";
import { dayText, HoursStatusPill, spanText } from "./parts";
import { changeLine, TimeFields } from "./time-fields";

// Confirm Your Event Hours: every event that waits for the hours this person
// worked, filled in from the schedule. What they type is kept until they confirm.
export function ConfirmCard({ hours, onChanged }: { hours: Pick<MyHours, "cards" | "positions" | "rates">; onChanged: () => void }) {
  return <Section title={<T id="compensation.confirm.title">Confirm Your Event Hours</T>}>
    <div className="pay-events">
      {hours.cards.map((card) => <EventToConfirm key={card.id} card={card} positions={hours.positions} rates={hours.rates} onChanged={onChanged} />)}
    </div>
  </Section>;
}

const SAVE_AFTER_MS = 800;
// Keeps what someone typed on a card a moment after they stop, and when they leave.
function useKeptLines(card: EventHoursCard) {
  const [typed, setTyped] = useState<EventHoursLine[] | null>(null);
  const unsaved = useRef<EventHoursLine[] | null>(null);
  const keep = () => {
    const lines = unsaved.current;
    unsaved.current = null;
    // Confirm sends the lines again, so a failure here loses nothing on screen.
    if (lines) void hoursApi.saveCard(card.id, lines).catch(() => undefined);
  };
  const keepNow = useRef(keep);
  keepNow.current = keep;
  useEffect(() => {
    if (!typed) return;
    const timer = window.setTimeout(() => keepNow.current(), SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [typed]);
  useEffect(() => () => keepNow.current(), []);
  return {
    lines: typed ?? card.lines.map(({ date, start, end, positionId, position }) => ({ date, start, end, positionId, position })),
    change: (lines: EventHoursLine[]) => { unsaved.current = lines; setTyped(lines); },
    settle: () => { unsaved.current = null; },
  };
}

function EventToConfirm({ card, positions, rates, onChanged }: { card: EventHoursCard; onChanged: () => void } & Pick<MyHours, "positions" | "rates">) {
  const { lines, change, settle } = useKeptLines(card);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const remove = useCopy("compensation.confirm.remove", "Remove This Position");
  const send = async (work: () => Promise<unknown>) => {
    settle();
    setSaving(true); setError("");
    try { await work(); onChanged(); }
    catch (e) { setError((e as Error).message); setSaving(false); }
  };
  const confirm = () => {
    if (root.current && focusInvalidTime(root.current)) return;
    const [problem] = lineProblems(lines);
    if (problem) return setError(problem.message);
    void send(() => hoursApi.confirmCard(card.id, lines));
  };
  const skip = async () => {
    const sure = await confirmDialog({
      title: <T id="compensation.not-worked.title" values={{ event: card.eventTitle }}>{"You didn't work {event}?"}</T>,
      body: <T id="compensation.not-worked.body">No hours are saved for it, and whoever approves its hours is told.</T>,
      confirmLabel: <T id="compensation.not-worked">I Didn't Work This Event</T>,
    });
    if (sure) void send(() => hoursApi.notWorked(card.id));
  };
  const last = lines.at(-1);
  return <div className="pay-event" ref={root} data-card={card.id}>
    <div className="pay-event__head">
      <RecordBubble kind="event" id={card.eventId}>{card.eventTitle}</RecordBubble>
      <span className="pay-quiet">{dayText(card.date)}{card.scheduled.length > 0 && <> · <T id="compensation.scheduled-times" values={{ times: scheduledText(card) }}>{"Scheduled {times}"}</T></>}</span>
      <HoursStatusPill status="to_confirm" />
    </div>
    {lines.map((line, index) => <TimeFields key={index} name={`${card.eventTitle}, Position ${index + 1}`} value={{ ...line, eventId: card.eventId }} position={line.position}
      positions={positions} rate={rateOnDay(rates, line.positionId, line.date)} disabled={saving}
      onChange={(edit) => { setError(""); change(changeLine(lines, index, edit, positions)); }}>
      {lines.length > 1 && <Button variant="ghost" size="icon" className="pay-line__remove" aria-label={remove} title={remove} disabled={saving}
        onClick={() => { setError(""); change(lines.filter((_, at) => at !== index)); }}><X size={16} aria-hidden="true" /></Button>}
    </TimeFields>)}
    <ErrorText message={error} />
    <div className="pay-event__actions">
      <Button variant="ghost" disabled={saving} onClick={() => void skip()}><T id="compensation.not-worked">I Didn't Work This Event</T></Button>
      <Button variant="outline" disabled={saving || !last || lines.length >= MAX_CARD_LINES}
        onClick={() => change([...lines, { date: last!.date, start: last!.end, end: "", positionId: null, position: "" }])}>
        <Plus size={16} aria-hidden="true" /><T id="compensation.confirm.add-position">Add a Position</T>
      </Button>
      <Button disabled={saving} onClick={confirm}><Check size={16} aria-hidden="true" /><T id="compensation.confirm.confirm">Confirm</T></Button>
    </div>
  </div>;
}

// "2:00 PM – 11:00 PM", or each position's own times when they differ.
function scheduledText({ scheduled }: Pick<EventHoursCard, "scheduled">) {
  const times = scheduled.filter((line) => line.start && line.end);
  return times.length ? times.map((line) => (scheduled.length > 1 ? `${line.position} ${spanText(line)}` : spanText(line))).join(", ") : "–";
}
