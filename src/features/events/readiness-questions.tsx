import { useState } from "react";
import type { ReadinessCheck } from "../../../shared/readiness";
import { businessTimeToUtc, formatBusinessWeekdayDate, formatBusinessDateTime, utcToBusinessTime } from "../../../shared/time";
import { Plural, T } from "../../app/copy";
import { Link } from "react-router-dom";
import { Button, ErrorText, FactDot, FormField } from "../../components/shared";
import { productionApi } from "../../services/production";
import { Dropdown } from "../../components/ui/Dropdown";
import { ReadinessKindChip } from "../common/readiness-kind";
import "./readiness-questions.css";

type Question = ReadinessCheck & { eventId: string; eventTitle?: string };
// The system's question for an open staff slot (worker/readiness/data-gaps.ts).
const isSlot = (check: Question) => check.key.startsWith("slot:");
const states = ["open", "answered", "dismissed"] as const;
export function readinessDue(dueAt: string | null | undefined, now = new Date()) {
  if (!dueAt) return null;
  const due = utcToBusinessTime(new Date(dueAt)).date;
  const today = utcToBusinessTime(now).date;
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  return { days, overdue: new Date(dueAt).getTime() < now.getTime(), date: formatBusinessWeekdayDate(due) };
}

export function ReadinessQuestions({ questions, eventId, events = [], onChanged }: {
  questions: Question[]; eventId?: string; events?: { id: string; title: string }[]; onChanged: () => void;
}) {
  // One set of chips, Open first; All shows every state.
  const [filter, setFilter] = useState<"all" | Question["state"]>("open");
  const [editing, setEditing] = useState<{ key: string; state: "answered" | "dismissed" } | null>(null);
  const [response, setResponse] = useState("");
  const [asking, setAsking] = useState(false);
  const [target, setTarget] = useState(eventId ?? "");
  const [question, setQuestion] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keyOf = (check: Question) => `${check.eventId}:${check.key}`;
  // The open "Who fills the … slot?" questions are one line per
  // event, with Assign opening the event's Staffing card.
  const openSlots = [...questions.filter((check) => check.state === "open" && isSlot(check)).reduce((events, check) => {
    const current = events.get(check.eventId);
    events.set(check.eventId, [current?.[0] ?? { id: check.eventId, title: check.eventTitle }, (current?.[1] ?? 0) + 1]);
    return events;
  }, new Map<string, [{ id: string; title?: string }, number]>()).values()];
  const counts = Object.fromEntries(states.map((state) => [state, questions.filter((check) => check.state === state).length]));
  const overdue = questions.filter((check) => check.state === "open" && readinessDue(check.dueAt)?.overdue).length;
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await action(); setEditing(null); setAsking(false); onChanged(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="readiness-questions" aria-label="Readiness Questions">
    <header><h3><T id="readiness.title">Readiness Questions</T></h3>
      <span><Plural id="readiness.counts" count={counts.open} values={{ open: counts.open, overdue }} one="{open} open question · {overdue} overdue" other="{open} open questions · {overdue} overdue" /></span>
      <Button variant="outline" onClick={() => { setAsking(true); setQuestion(""); setDue(""); }}><T id="readiness.ask">Ask a Question</T></Button>
    </header>
    <ErrorText message={error} />
    <div className="readiness-filters" role="group" aria-label="Question Status">
      {states.map((state) => <Button key={state} variant={filter === state ? "default" : "outline"} aria-pressed={filter === state} onClick={() => { setFilter(state);  }}>
        <T id={`readiness.filter.${state}`} values={{ count: counts[state] }}>{`${state[0].toUpperCase()}${state.slice(1)} {count}`}</T>
      </Button>)}
      <Button variant={filter === "all" ? "default" : "outline"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}><T id="readiness.all">All</T></Button>
    </div>
    {asking && <form className="readiness-answer" onSubmit={(event) => { event.preventDefault(); if (target) void run(() => productionApi.ask(target, question, due ? businessTimeToUtc(due, "23:59").toISOString() : null)); }}>
      {!eventId && <Dropdown aria-label="Event" value={target} options={events.map((event) => ({ value: event.id, label: event.title }))} onValueChange={setTarget} />}
      <FormField label={<T id="readiness.question">Question</T>}><textarea required value={question} maxLength={2000} onChange={(event) => setQuestion(event.target.value)} /></FormField>
      <FormField label={<T id="readiness.due-date">Due Date</T>}><input type="date" value={due} onChange={(event) => setDue(event.target.value)} /></FormField>
      <div className="page-actions"><Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => setAsking(false)}><T id="readiness.cancel">Cancel</T></Button><Button shortcut="save" type="submit" disabled={busy || !target || !question.trim()}><T id="readiness.save-question">Save Question</T></Button></div>
    </form>}
    {states.filter((state) => filter === "all" || filter === state).map((state) => <div key={state} data-question-group={state}>
      {state === "open" && openSlots.map(([event, count]) => <div key={`slots:${event.id}`} className="readiness-slots" data-slots-event={event.id}>
        <span>{event.title
          ? <Plural id="readiness.open-slots" count={count} values={{ event: event.title }} one="{event}: {count} open slot" other="{event}: {count} open slots" />
          : <Plural id="readiness.open-slots-here" count={count} one="{count} open staff slot" other="{count} open staff slots" />}</span>
        <Button variant="outline" asChild><Link to={`/events/${event.id}?tab=staff`} aria-label={`Assign ${event.title ?? "staff"}`}><T id="readiness.assign">Assign</T></Link></Button>
      </div>)}
      {questions.filter((check) => check.state === state && !(state === "open" && isSlot(check))).map((check) => {
        const key = keyOf(check); const date = readinessDue(check.dueAt);
        return <article key={key} className="readiness-question">
          <div className="readiness-question__tags">
            <span className="badge"><T id={`readiness.state.${state}`}>{state[0].toUpperCase() + state.slice(1)}</T></span>
            <ReadinessKindChip kind={check.kind} />
            {check.eventTitle && <strong>{check.eventTitle}</strong>}
          </div>
          <p>{check.question}</p>
          {date && <p className={date.overdue && state === "open" ? "readiness-overdue" : undefined}><T id="readiness.due" values={{ date: date.date }}>{"Due {date}"}</T><FactDot />
            {date.days < 0 ? <Plural id="readiness.days-ago" count={-date.days} values={{ days: -date.days }} one="{days} day ago" other="{days} days ago" />
              : <Plural id="readiness.in-days" count={date.days} values={{ days: date.days }} one="in {days} day" other="in {days} days" />}</p>}
          <small><T id="readiness.asked-by" values={{ name: check.askedByName ?? "System", time: check.askedAt ? formatBusinessDateTime(check.askedAt) : "" }}>{"Asked by {name} · {time}"}</T></small>
          {state !== "open" && <><p>{check.response}</p><small><T id="readiness.responded-by" values={{ name: check.respondedByName ?? "Unknown user", time: check.respondedAt ? formatBusinessDateTime(check.respondedAt) : "" }}>{"{name} · {time}"}</T></small></>}
          {editing?.key === key ? <form className="readiness-answer" onSubmit={(event) => { event.preventDefault(); void run(() => productionApi.respond(check.eventId, check, editing.state, response)); }}>
            <textarea aria-label={editing.state === "answered" ? "Answer" : "Dismissal Reason (Optional)"} value={response} required={editing.state === "answered"} maxLength={2000} onChange={(event) => setResponse(event.target.value)} />
            <div className="page-actions"><Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => setEditing(null)}><T id="readiness.cancel">Cancel</T></Button><Button shortcut="save" type="submit" disabled={busy}><T id={editing.state === "answered" ? "readiness.save-answer" : "readiness.dismiss"}>{editing.state === "answered" ? "Save answer" : "Dismiss"}</T></Button></div>
          </form> : <div className="page-actions">
            <Button variant="outline" disabled={busy} onClick={() => { setEditing({ key, state: "answered" }); setResponse(check.response ?? ""); }}><T id={state === "open" ? "readiness.answer" : "readiness.edit-answer"}>{state === "open" ? "Answer" : "Edit answer"}</T></Button>
            {state === "open" ? <Button variant="ghost" disabled={busy} onClick={() => { setEditing({ key, state: "dismissed" }); setResponse(""); }}><T id="readiness.dismiss">Dismiss</T></Button>
              : <Button variant="ghost" disabled={busy} onClick={() => void run(() => productionApi.respond(check.eventId, check, "open", ""))}><T id="readiness.reopen">Reopen</T></Button>}
          </div>}
        </article>;
      })}
    </div>)}
  </section>;
}
