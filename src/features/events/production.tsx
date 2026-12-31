import { EVENT_STOCK_CARDS_ON } from "../../../shared/event-hub";
import { startCase } from "../../../shared/start-case";
import { ReadinessQuestions } from "./readiness-questions";
import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { productionWindows, type ProductionItem, type ProductionWindow } from "../../../shared/production";
import { formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { counted } from "../../../shared/plural";
import { useResource } from "../../app/useResource";
import { Button, Facts, FilterBar, LoadingSkeleton, ErrorText, RecordBubble } from "../../components/shared";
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
// Truck work is listed only while events have their stock cards.
const workTypes = (Object.keys(typeLabels) as (keyof typeof typeLabels)[]).filter((type) => type !== "truck" || EVENT_STOCK_CARDS_ON);
// Departments read as labels ("hot line" → "Hot Line").
const teamLabel = startCase;
const clockOf = (instant: string) => {
  const [hours, minutes] = utcToBusinessTime(new Date(instant)).time.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
};
// A task line's task id: "task:<id>:<version>".
const taskIdOf = (item: ProductionItem) => (item.id.startsWith("task:") ? item.id.split(":")[1] : null);

export function ProductionOverviewPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  // A link can name an event and the days to show (productionPath).
  const [params] = useSearchParams();
  const linkedDays = productionWindows.find((value) => String(value) === params.get("days")) ?? 7;
  const linkedEvent = params.getAll("event");
  const [days, setDays] = useState<ProductionWindow>(linkedDays);
  const [eventId, setEventId] = useState<string[]>(linkedEvent);
  const [team, setTeam] = useState<string[]>([]);
  const [type, setType] = useState<string[]>([]);
  const [showDone, setShowDone] = useState(false);
  const done = useFilterSet({ showDone: [showDone, setShowDone, false] });
  const filters = useFilterSet({
    days: [days, setDays, 7], team: [team, setTeam, []], type: [type, setType, []], eventId: [eventId, setEventId, []],
  });
  // Another link opened from the page itself.
  const [link, setLink] = useState(params.toString());
  if (link !== params.toString()) {
    setLink(params.toString());
    setDays(linkedDays);
    setEventId(linkedEvent);
  }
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
    <Block id="readiness" name="Readiness Questions" h={6}>
    <ErrorText message={error} />
    <ErrorText message={overview.error} />
    {!overview.data && !overview.error && <LoadingSkeleton />}
    <ReadinessQuestions questions={readiness} events={events.map(([id, title]) => ({ id, title }))} onChanged={() => overview.reload()} />
    </Block>
    <Block id="days" name="Days" h={30}>
    <FilterBar state={{ ...filters, also: done }} actionsOf="production.days">
      <FilterItem id="production.days" name="Days" keys={["days"]}><Dropdown variant="filter" aria-label="Days" value={String(days)}
        options={productionWindows.map((value) => ({ value: String(value),
          label: <Plural id="production.overview.next-days" count={value} values={{ days: value }} one="Next {days} Day" other="Next {days} Days" />, text: `Next ${counted(value, "Day")}` }))}
        onValueChange={(next) => setDays(Number(next) as ProductionWindow)} /></FilterItem>
      <FilterItem id="production.team" name="Team" keys={["team"]}><MultiFilter label="Team" value={team}
        options={teams.map((value) => ({ value, label: teamLabel(value), text: teamLabel(value) }))} onChange={setTeam} /></FilterItem>
      <FilterItem id="production.type" name="Type" keys={["type"]}><MultiFilter label="Type" value={type}
        options={workTypes.map((value) => ({ value, label: <LabelT id="labels.production-type" value={value}>{typeLabels[value]}</LabelT>, text: typeLabels[value] }))}
        onChange={setType} /></FilterItem>
      <FilterItem id="production.event" name="Event" keys={["eventId"]}><MultiFilter label="Event" value={eventId}
        options={events.map(([id, title]) => ({ value: id, label: title }))} onChange={setEventId} /></FilterItem>
      {doneCount > 0 && <FilterItem id="production.show-done" name="Show Done" keys={["showDone"]}><Button variant="ghost" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>
        {showDone ? <T id="production.overview.hide-done" values={{ count: doneCount }}>{"Hide Done ({count})"}</T>
          : <T id="production.overview.show-done" values={{ count: doneCount }}>{"Show Done ({count})"}</T>}
      </Button></FilterItem>}
    </FilterBar>
    {overview.data && !shownDays.length && <p className="muted"><T id="production.production-overview-page.no-matching-work">No matching work.</T></p>}
    {shownDays.map((day) => <section key={day.date} className="production-day" aria-label={weekday(day.date)}>
      <header>
        <h2>{day.date === today ? <T id="production.overview.today-date" values={{ date: weekday(day.date) }}>{"Today · {date}"}</T> : weekday(day.date)}</h2>
        <small><Plural id="production.overview.items" count={day.items.length} one="{count} item" other="{count} items" /></small>
      </header>
      {day.overcommitted && <p role="status" className="production-capacity"><Plural id="production.production-overview-page.all-trucks-are-assigned-assignments" count={day.truckCapacity} values={{ truckCapacity: day.truckCapacity, trucksAssigned: day.trucksAssigned }} one="The one truck is assigned ({trucksAssigned} assignments)." other="All {truckCapacity} trucks are assigned ({trucksAssigned} assignments)." /></p>}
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
          <Facts className="production-facts">
            <RecordBubble kind="event" id={item.eventId} className="production-event">{item.eventTitle}</RecordBubble>
            <Link to={`/events/${item.eventId}/operations`} className="tap-target production-operations"><T id="production.operations">Operations</T></Link>
          </Facts>
          <span className="production-team">{teamLabel(item.team)}</span>
          {item.type === "shortage"
            ? <>
              <span className="production-due production-due--late">{formatBusinessDate(item.due)}</span>
              {can("order_lists.write") && <Button variant="outline" onClick={() => void addToOrderList(item)}>
                <T id="production.overview.add-to-order-list">Add to Order List</T>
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
