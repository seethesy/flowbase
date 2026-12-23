import { ReadinessQuestions } from "./readiness-questions";
import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { productionWindows, type ProductionItem, type ProductionWindow } from "../../../shared/production";
import { formatBusinessDate, formatBusinessDateTime, utcToBusinessTime } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import { Button, FilterBar, LoadingSkeleton, Section, ErrorText, RecordBubble } from "../../components/shared";
import { productionApi } from "../../services/production";
import { LabelT, Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { RoundCheck } from "../../components/ui/round-check";
import { tasksApi } from "../../services/tasks";
import { orderListsApi } from "../../services/order-lists";
import { weekday } from "./calendar-entries";
import { EventsHeading } from "./events-heading";
import "./production.css";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { FilterItem } from "../../app/live-edit/layout-row";

// A due time as "Dec 8, 2026, 6:00 PM"; items group by their New York date.
const when = (instant: string) => formatBusinessDateTime(instant);
const dueDay = (instant: string) => utcToBusinessTime(new Date(instant)).date;

function Item({ item }: { item: ProductionItem }) {
  return <li className="production-item">
    <span aria-label={item.complete ? "Complete" : "Open"}>{item.complete ? "✓" : "○"}</span>
    <span><RecordBubble kind="event" id={item.eventId}>{item.eventTitle}</RecordBubble> · {item.title}</span>
    <small>{when(item.due)}</small>
  </li>;
}

export function EventProductionSection({ eventId }: { eventId: string }) {
  const list = useResource(["production-event", eventId], () => productionApi.event(eventId));
  const readiness = useResource(["production-readiness", eventId], () => productionApi.readiness(eventId));
  const grouped = list.data?.items.reduce<Record<string, ProductionItem[]>>((result, item) => {
    (result[dueDay(item.due)] ??= []).push(item);
    return result;
  }, {}) ?? {};
  return <Section title={<T id="production.event-production-section.production-list">Production list</T>}>
    <ErrorText message={list.error} />
    {!list.data && !list.error && <LoadingSkeleton />}
    {list.data && <>
      <p><strong><T id="production.event-production-section.complete" values={{ percent: list.data.percent }}>{"{percent}% complete"}</T></strong><T id="production.event-production-section.of-items" values={{ complete: list.data.complete, total: list.data.total }}>{" · {complete} of {total} items"}</T></p>
      {list.data.items.length === 0 && <p className="muted"><T id="production.event-production-section.no-assigned-production-items-yet">No assigned production items yet.</T></p>}
      {Object.entries(grouped).map(([date, items]) =>
        <div key={date}><h3>{formatBusinessDate(date)}</h3><ul className="production-items">{items.map((item) => <Item key={item.id} item={item} />)}</ul></div>)}
      {readiness.data && <ReadinessQuestions questions={readiness.data.map((check) => ({ ...check, eventId }))} eventId={eventId} onChanged={() => { readiness.reload(); list.reload(); }} />}
      <Link to={`/events/${eventId}/operations`}><T id="production.operations">Operations</T></Link>
    </>}
  </Section>;
}

// The Events screen's Production tab: readiness questions for the
// events in the window, then the work grouped by day, each line with its type,
// a round check, the event, team and due time. Tasks are checked off here (the
// task's own status); other work completes on its own page and shows its state.
// Shortages offer "Add to order list": a draft order list from the order-by day
// through the event, opened for editing.
const typeLabels: Record<Exclude<ProductionItem["type"], "readiness">, string> = {
  task: "Task",
  pull: "Pull",
  kitchen: "Kitchen",
  shortage: "Shortage",
  staff: "Staff",
  truck: "Truck",
  order: "Order",
  setup: "Setup",
};
const workTypes = Object.keys(typeLabels) as (keyof typeof typeLabels)[];
// Departments read in sentence case ("hot line" → "Hot line").
const teamLabel = (team: string) => team.charAt(0).toUpperCase() + team.slice(1);
const clockOf = (instant: string) => {
  const [hours, minutes] = utcToBusinessTime(new Date(instant)).time.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
};
// A task line's task id: "task:<id>:<version>".
const taskIdOf = (item: ProductionItem) => (item.id.startsWith("task:") ? item.id.split(":")[1] : null);

export function ProductionOverviewPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [days, setDays] = useState<ProductionWindow>(7);
  const [eventId, setEventId] = useState<string[]>([]);
  const [team, setTeam] = useState<string[]>([]);
  const [type, setType] = useState<string[]>([]);
  const [showDone, setShowDone] = useState(false);
  const done = useFilterSet({ showDone: [showDone, setShowDone, false] });
  const filters = useFilterSet({
    days: [days, setDays, 7], team: [team, setTeam, []], type: [type, setType, []], eventId: [eventId, setEventId, []],
  });
  const [error, setError] = useState("");
  // Done work is hidden until Show done.
  const overview = useResource(["production-overview", days], () => productionApi.overview(days));
  const today = utcToBusinessTime(new Date()).date;
  const items = overview.data?.days.flatMap((day) => day.items) ?? [];
  const events = [...new Map(items.map((item) => [item.eventId, item.eventTitle])).entries()];
  const teams = [...new Set(items.map((item) => item.team))].sort();
  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try { await action(); overview.reload(); }
    catch (cause) { setError((cause as Error).message); }
  };
  // A task's check shows at once and goes back if the save fails.
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const isChecked = (item: ProductionItem) => {
    const id = taskIdOf(item);
    return id && id in checked ? checked[id] : item.complete;
  };
  const toggle = (item: ProductionItem) => {
    const id = taskIdOf(item);
    if (!id) return;
    const next = !isChecked(item);
    setChecked((current) => ({ ...current, [id]: next }));
    void run(async () => {
      try { await tasksApi.updateSummary(id, { status: next ? "done" : "todo" }); }
      catch (cause) {
        setChecked((current) => ({ ...current, [id]: !next }));
        throw cause;
      }
    });
  };
  const addToOrderList = (item: ProductionItem) =>
    run(async () => {
      const from = utcToBusinessTime(new Date(item.due)).date;
      const list = await orderListsApi.create(from < item.eventDate ? from : item.eventDate, item.eventDate);
      navigate(`/inventory/orders/${list.id}`);
    });
  const readiness = (overview.data?.readiness ?? []).filter((check) => !eventId.length || eventId.includes(check.eventId));
  const matching = (overview.data?.days ?? [])
    .map((day) => ({
      ...day,
      items: day.items.filter((item) => (!eventId.length || eventId.includes(item.eventId)) && (!team.length || team.includes(item.team)) && (!type.length || type.includes(item.type))),
    }));
  const doneCount = matching.reduce((count, day) => count + day.items.filter((item) => isChecked(item)).length, 0);
  const shownDays = matching
    .map((day) => ({ ...day, items: showDone ? day.items : day.items.filter((item) => !isChecked(item)) }))
    .filter((day) => day.items.length || day.overcommitted || day.truckConflict || day.staffOvercommitted);
  return <>
    <EventsHeading tab="production" />
    <PageGrid pageKey="production.overview">
    <Block id="readiness" name="Readiness questions" h={6}>
    <ErrorText message={error} />
    <ErrorText message={overview.error} />
    {!overview.data && !overview.error && <LoadingSkeleton />}
    <ReadinessQuestions questions={readiness} events={events.map(([id, title]) => ({ id, title }))} onChanged={() => overview.reload()} />
    </Block>
    <Block id="days" name="Days" h={30}>
    <FilterBar state={{ ...filters, also: done }} actionsOf="production.days">
      <FilterItem id="production.days" name="Days" keys={["days"]}><Dropdown variant="filter" aria-label="Days" value={String(days)}
        options={productionWindows.map((value) => ({ value: String(value),
          label: <T id="production.overview.next-days" values={{ days: value }}>{"Next {days} days"}</T>, text: `Next ${value} days` }))}
        onValueChange={(next) => setDays(Number(next) as ProductionWindow)} /></FilterItem>
      <FilterItem id="production.team" name="Team" keys={["team"]}><MultiFilter label="Team" value={team}
        options={teams.map((value) => ({ value, label: teamLabel(value), text: teamLabel(value) }))} onChange={setTeam} /></FilterItem>
      <FilterItem id="production.type" name="Type" keys={["type"]}><MultiFilter label="Type" value={type}
        options={workTypes.map((value) => ({ value, label: <LabelT id="labels.production-type" value={value}>{typeLabels[value]}</LabelT>, text: typeLabels[value] }))}
        onChange={setType} /></FilterItem>
      <FilterItem id="production.event" name="Event" keys={["eventId"]}><MultiFilter label="Event" value={eventId}
        options={events.map(([id, title]) => ({ value: id, label: title }))} onChange={setEventId} /></FilterItem>
      {doneCount > 0 && <FilterItem id="production.show-done" name="Show done" keys={["showDone"]}><Button variant="ghost" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>
        {showDone ? <T id="production.overview.hide-done" values={{ count: doneCount }}>{"Hide done ({count})"}</T>
          : <T id="production.overview.show-done" values={{ count: doneCount }}>{"Show done ({count})"}</T>}
      </Button></FilterItem>}
    </FilterBar>
    {overview.data && !shownDays.length && <p className="muted"><T id="production.production-overview-page.no-matching-work">No matching work.</T></p>}
    {shownDays.map((day) => <section key={day.date} className="production-day" aria-label={weekday(day.date)}>
      <header>
        <h2>{day.date === today ? <T id="production.overview.today-date" values={{ date: weekday(day.date) }}>{"Today · {date}"}</T> : weekday(day.date)}</h2>
        <small><Plural id="production.overview.items" count={day.items.length} one="{count} item" other="{count} items" /></small>
      </header>
      {day.overcommitted && <p role="status" className="production-capacity"><T id="production.production-overview-page.all-trucks-are-assigned-assignments" values={{ truckCapacity: day.truckCapacity, trucksAssigned: day.trucksAssigned }}>{"All {truckCapacity} trucks are assigned ({trucksAssigned} assignments)."}</T></p>}
      {day.truckConflict && <p role="status" className="production-capacity"><T id="production.production-overview-page.truck-assignments-overlap">Truck assignments overlap.</T></p>}
      {day.staffOvercommitted && <p role="status" className="production-capacity"><T id="production.production-overview-page.staff-shifts-overlap">Staff shifts overlap.</T></p>}
      <ul className="production-work">
        {day.items.map((item) => <li key={`${item.eventId}:${item.id}`} className={isChecked(item) ? "complete" : undefined}>
          {item.type === "shortage"
            ? <span className="production-check-spacer" />
            : <RoundCheck checked={isChecked(item)} disabled={!taskIdOf(item)}
              aria-label={`Complete ${item.title}`} onChange={() => toggle(item)} />}
          <span className={`pill production-type production-type--${item.type}`}>
            {item.type !== "readiness" && <LabelT id="labels.production-type" value={item.type}>{typeLabels[item.type]}</LabelT>}
          </span>
          <span className="production-title">{item.title}</span>
          <span><RecordBubble kind="event" id={item.eventId} className="production-event">{item.eventTitle}</RecordBubble> · <Link to={`/events/${item.eventId}/operations`}><T id="production.operations">Operations</T></Link></span>
          <span className="production-team">{teamLabel(item.team)}</span>
          {item.type === "shortage"
            ? <>
              <span className="production-due production-due--late">{formatBusinessDate(item.due)}</span>
              {can("order_lists.write") && <Button variant="outline" onClick={() => void addToOrderList(item)}>
                <T id="production.overview.add-to-order-list">Add to order list</T>
              </Button>}
            </>
            : <span className="production-due">{clockOf(item.due)}</span>}
        </li>)}
      </ul>
    </section>)}
    </Block>
    </PageGrid>
  </>;
}
