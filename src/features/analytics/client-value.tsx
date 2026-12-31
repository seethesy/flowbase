import { useState, type ReactNode } from "react";
import type { ClientRow, ClientValues, RepeatClients } from "../../../shared/analytics-clients";
import { answerValue, type Answer, type FigureKey } from "../../../shared/analytics";
import { describeRange } from "../../../shared/report-periods";
import { formatBusinessLongDate } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { formatFigure } from "../../components/reports/format";
import { RecordTable, type RecordColumn } from "../../components/reports/record-table";
import { ReportCard } from "../../components/reports/report-card";
import { hasNumber, reportStatus } from "../../components/reports/report-state";
import { SearchInput } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { clientReportsApi } from "../../services/analytics-clients";
import { useEventTypes, useReportFilters } from "./filters";

// Rows a long table starts with.
export const ROWS_SHOWN = 25;

// Beside a number that some of the row's events aren't in yet: how many are.
export function countedNote(answer: Answer | undefined): ReactNode {
  // An event with no date isn't one of the row's: it falls in no period.
  const out = answer?.leftOut.reduce((all, { reason, count }) => (reason === "no_date" ? all : all + count), 0) ?? 0;
  if (!answer || !out || answerValue(answer) === null) return null;
  return <Plural id="analytics.reports.of-events" count={answer.records + out} values={{ counted: answer.records, all: answer.records + out }} one="{counted} of {all} event" other="{counted} of {all} events" />;
}
export const figureOf = (row: { figures: Partial<Record<FigureKey, Answer>> }, key: FigureKey) => {
  const answer = row.figures[key];
  return answer ? answerValue(answer) : null;
};

const columns = (costs: boolean): RecordColumn<ClientRow>[] => {
  const money = (key: FigureKey, name: ReactNode): RecordColumn<ClientRow> =>
    ({ key, name, unit: "money", read: (row) => figureOf(row, key), note: (row) => countedNote(row.figures[key]) });
  return [
    money("revenue", <T id="analytics.client-value.realized">Realized Revenue</T>),
    money("booked_revenue", <T id="analytics.client-value.booked">Booked</T>),
    ...(costs ? [money("profit", <T id="analytics.client-value.profit">Profit</T>)] : []),
    { key: "events", name: <T id="analytics.client-value.events">Events</T>, unit: "count", read: (row) => row.events },
    { key: "last-booking", name: <T id="analytics.client-value.last-booking">Last Booking</T>, unit: "date", read: (row) => row.lastBooking },
  ];
};

// What each client has been worth: all time, or in the page's period, and how
// many of the clients of the period before came back.
export function ClientValueReport() {
  const { range, types } = useReportFilters();
  const { named } = useEventTypes();
  const { can } = usePermissions();
  const [shows, setShows] = useState<"lifetime" | "period">("lifetime");
  const [search, setSearch] = useState("");
  const load = useResource(["analytics", "clients", range.from, range.to, ...types], () => clientReportsApi.clients({ ...range, types }));
  const searchFor = useCopy("analytics.client-value.search", "Search clients");
  const showLabel = useCopy("analytics.client-value.show", "Show Activity From");
  const views = [
    { value: "lifetime", label: useCopy("analytics.client-value.lifetime", "Lifetime") },
    { value: "period", label: useCopy("analytics.client-value.period", "Selected Period") },
  ] as const;
  const label = useCopy("analytics.client-value.title", "Client Lifetime Value");
  const { data } = load;
  const values = data?.[shows];
  const lifetime = shows === "lifetime";
  const wanted = search.trim().toLowerCase();
  const rows = values?.rows.filter((row) => row.name.toLowerCase().includes(wanted)) ?? [];
  const covers = lifetime
    ? data && <T id="analytics.client-value.all-time" values={{ date: formatBusinessLongDate(data.asOf) }}>{"All time, as of {date}"}</T>
    : <T id="analytics.client-value.period-activity" values={{ period: describeRange(range) }}>{"Activity in {period}, not lifetime"}</T>;
  return (
    <ReportCard
      title={<T id="analytics.client-value.title">Client Lifetime Value</T>}
      period={covers}
      filters={named(types)}
      basis={lifetime ? undefined : "event_date"}
      status={reportStatus(load, (report) => report[shows].answer)}
      action={<span className="report-view"><SegmentedControl quiet label={showLabel} value={shows} options={views} onChange={setShows} /></span>}
      figure={data && <RepeatFigure repeat={data.repeat} period={describeRange(range)} />}
      summary={values && <Summary values={values} />}
      table={data && (
        <div className="report-records">
          <SearchInput value={search} onChange={setSearch} placeholder={searchFor} copyId="analytics.client-value.search" clearOnEscape />
          <RecordTable label={label} category={<T id="analytics.client-value.client">Client</T>} rows={rows} name={(row) => row.name}
            columns={columns(data.costs)} sort={{ by: "revenue", down: true }} pageSize={ROWS_SHOWN}
            link={can("clients.read") ? (row) => `/clients/${row.key}` : undefined}
            empty={<T id="analytics.client-value.no-match" values={{ search: search.trim() }}>{"No client matches “{search}”."}</T>} />
        </div>
      )}
      words={{
        none: lifetime ? <T id="analytics.client-value.none">No client has a booked event yet.</T> : <T id="analytics.client-value.none-in-period">No client has a booked event in this period.</T>,
        counted: (count) => <Plural id="analytics.client-value.counted" count={count} one="{count} booked event" other="{count} booked events" />,
      }}
      calculation={<>
        <T id="analytics.client-value.how">Realized Revenue is a client's finished events. Booked is every booked event, finished or still to come, so it already holds Realized Revenue: the two are never added. Events counts each booked event once, however many proposals it had, and Last Booking is the latest day one of them was booked. A canceled event is in no column. Selected Period reads only the events that take place in the period.</T>
        {data?.costs && <>{" "}<T id="analytics.client-value.how-profit">Profit is revenue less cost, for finished events whose costs are marked complete.</T></>}
        {" "}<T id="analytics.client-value.how-repeat">Repeat Clients takes the clients who booked an event in the period before this one, of the same length, and counts how many booked another in this one. It goes by the day an event was booked. Clients new in this period are not in it.</T>
      </>}
    />
  );
}

function Summary({ values }: { values: ClientValues }) {
  const [booked, realized] = [figureOf(values, "booked_revenue"), figureOf(values, "revenue")];
  const clients = <Plural id="analytics.client-value.clients" count={values.rows.length} one="{count} client" other="{count} clients" />;
  if (booked === null) return <T id="analytics.client-value.summary-no-totals" values={{ clients }}>{"{clients} with booked events, none with a total yet."}</T>;
  const worth = { clients, booked: formatFigure(booked, "money") };
  // Finished events with no total yet are worth an unknown amount, not nothing.
  if (values.figures.revenue?.state === "not_enough_data")
    return <T id="analytics.client-value.summary-booked" values={worth}>{"{clients} with booked events worth {booked}."}</T>;
  return (
    <T id="analytics.client-value.summary" values={{ ...worth, realized: formatFigure(realized ?? 0, "money") }}>
      {"{clients} with booked events worth {booked}, of which {realized} is from finished events."}
    </T>
  );
}

function RepeatFigure({ repeat, period }: { repeat: RepeatClients; period: string }) {
  const before = describeRange(repeat.before);
  return (
    <div className="report-figure" role="group" aria-label={useCopy("analytics.repeat-clients.title", "Repeat Clients")}>
      <span className="report-stat__label"><T id="analytics.repeat-clients.title">Repeat Clients</T></span>
      {hasNumber(repeat.answer) ? <>
        <strong className="report-stat__value">{formatFigure(repeat.answer.value, "percent")}</strong>
        <span><Plural id="analytics.repeat-clients.counts" count={repeat.of} values={{ again: repeat.again, of: repeat.of, before, period }} one="{again} of {of} client who booked in {before} booked again in {period}." other="{again} of {of} clients who booked in {before} booked again in {period}." /></span>
      </> : (
        <span><T id="shared.report-state.not-enough-data">Not enough data to calculate.</T>{" "}
          <T id="analytics.repeat-clients.no-base" values={{ before }}>{"No client is known to have booked in {before}."}</T></span>
      )}
      {repeat.answer.leftOut.map(({ reason, count }) => (
        <small key={reason}><Plural id="analytics.repeat-clients.unknown-day" count={count} one="{count} booked event isn't counted: the day it was booked isn't known." other="{count} booked events aren't counted: the days they were booked aren't known." /></small>
      ))}
    </div>
  );
}
