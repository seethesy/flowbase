import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { joined, Plural, T, useCopy } from "../../app/copy";
import { DateFilter } from "../../components/filter-row";
import { useFilterNotes, type ReportFilter } from "../../components/reports/filter-notes";
import { Button } from "../../components/ui/button";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { useBusinessSettings } from "../../services/settings";
import { eventTypeKey } from "../../../shared/analytics";
import { isInternalEventType } from "../../../shared/core-records";
import { defaultFilters, filtersFrom, filtersTo, isDefaultFilters, type ReportFilters } from "../../../shared/report-filters";
import { choiceRange, describeRange, EARLIEST_DAY, LATEST_DAY, periodPresets, rangeProblem, type DateRange, type PeriodPreset } from "../../../shared/report-periods";
import { businessToday } from "../../../shared/time";

// The Period and Event Type of every Analytics tab, read from the address and
// written back to it (shared/report-filters.ts). `range` is the dates the period
// stands for today, in New York.
export function useReportFilters() {
  const [params, setParams] = useSearchParams();
  const filters = filtersFrom(params);
  return {
    ...filters,
    range: choiceRange(filters.period, businessToday()),
    isDefault: isDefaultFilters(filters),
    set: (change: Partial<ReportFilters>) => setParams((now) => filtersTo(now, { ...filtersFrom(now), ...change }), { replace: true }),
  };
}

const CUSTOM = "custom";
const presetNames: Record<PeriodPreset, ReactNode> = {
  "this-month": <T id="analytics.period.this-month">This Month</T>,
  "last-month": <T id="analytics.period.last-month">Last Month</T>,
  "this-quarter": <T id="analytics.period.this-quarter">This Quarter</T>,
  "this-year": <T id="analytics.period.this-year">This Year</T>,
  "last-12-months": <T id="analytics.period.last-12-months">Last 12 Months</T>,
};
const periodOptions: DropdownOption[] = [
  ...periodPresets.map((value) => ({ value, label: presetNames[value] })),
  { value: CUSTOM, label: <T id="analytics.period.custom">Custom Range</T> },
];

// One row above every tab's reports: Period, Event Type, what is chosen in words
// and, once something is, Clear Filters. A report that can't use a filter has its
// note under that control.
export function ReportFilterBar() {
  const { period, types, range, isDefault, set } = useReportFilters();
  const bar = useRef<HTMLDivElement>(null);
  const label = useCopy("analytics.filters.label", "Filters for Every Report");
  const custom = typeof period === "object";
  const { named } = useEventTypes();
  return (
    <div className="report-filters" role="group" aria-label={label} ref={bar}>
      <Field name={<T id="analytics.filters.period">Period</T>} filter="period"
        control={(names) => (
          <Dropdown {...names} variant="filter" className={custom || period !== defaultFilters.period ? "is-filtering" : undefined}
            options={periodOptions} value={custom ? CUSTOM : period}
            // A custom range starts as the dates on show.
            onValueChange={(next) => set({ period: periodPresets.find((preset) => preset === next) ?? range })} />
        )}>
        {custom && <CustomRange range={period} onChange={(dates) => set({ period: dates })} />}
      </Field>
      <Field name={<T id="analytics.filters.event-type">Event Type</T>} filter="event_type"
        control={(names) => <EventTypes {...names} value={types} onChange={(next) => set({ types: next })} />} />
      <p className="report-filters__shown" aria-live="polite">{joined([describeRange(range), named(types).join(", ")])}</p>
      {!isDefault && (
        <Button variant="ghost" onClick={() => {
          set(defaultFilters);
          // The button goes away with the filters: the focus stays in the row.
          bar.current?.querySelector<HTMLElement>("[role=combobox]")?.focus();
        }}>
          <X size={14} aria-hidden="true" /><T id="analytics.filters.clear">Clear Filters</T>
        </Button>
      )}
    </div>
  );
}

type ControlNames = { "aria-labelledby": string; "aria-describedby"?: string };
function Field({ name, filter, control, children }: {
  name: ReactNode; filter: ReportFilter; control: (names: ControlNames) => ReactNode; children?: ReactNode;
}) {
  const id = useId();
  const notes = useFilterNotes().filter(({ ignores }) => ignores.includes(filter));
  return (
    <div className="report-filters__field">
      <span className="report-filters__name" id={id}>{name}</span>
      {control({ "aria-labelledby": id, "aria-describedby": notes.length ? `${id}-notes` : undefined })}
      {children}
      {notes.length > 0 && (
        <span className="report-filters__notes" id={`${id}-notes`}>
          {notes.map((note) => (
            <span key={note.id}>
              <T id="analytics.filters.not-used" values={{ filter: name, report: note.report }}>{"{filter} does not apply to {report}."}</T>
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

// The company's event types. Internal events are in no report, so Internal isn't
// one of them. An address may write a type in its own capitals: `named` gives the
// list's.
const same = (a: string) => (b: { label: string }) => eventTypeKey(a) === eventTypeKey(b.label);
export function useEventTypes() {
  const listed = (useBusinessSettings().lists.event_type ?? []).filter(({ label }) => !isInternalEventType(label));
  return { listed, named: (types: readonly string[]) => types.map((type) => listed.find(same(type))?.label ?? type) };
}

// Archived types come last: old events still have them.
function EventTypes({ value, onChange, ...names }: ControlNames & { value: string[]; onChange: (types: string[]) => void }) {
  const { listed, named } = useEventTypes();
  const chosen = named(value);
  const options: DropdownOption[] = [
    ...listed.filter(({ archived }) => !archived).map(({ label }) => ({ value: label, label, text: label })),
    ...listed.filter(({ archived }) => archived).map(({ label }) => ({
      value: label, text: label, label: <T id="analytics.filters.archived-type" values={{ type: label }}>{"{type} (Archived)"}</T>,
    })),
    // From an address: a type that has left the list.
    ...chosen.filter((type) => !listed.some(same(type))).map((type) => ({ value: type, label: type, text: type })),
  ];
  return (
    <Dropdown {...names} multiple checkboxes searchable variant="filter" className={chosen.length ? "is-filtering" : undefined}
      placeholder={<T id="analytics.filters.all-event-types">All Event Types</T>}
      summary={chosen.length === 1 ? chosen[0]
        : chosen.length ? <Plural id="analytics.filters.event-types" count={chosen.length} one="{count} Event Type" other="{count} Event Types" />
        : undefined}
      options={options} value={chosen} onValueChange={onChange} />
  );
}

// Two dates of the person's own. What they type stays theirs until it makes a
// period, so a date half typed changes nothing yet.
function CustomRange({ range, onChange }: { range: DateRange; onChange: (range: DateRange) => void }) {
  const [draft, setDraft] = useState(range);
  const [left, setLeft] = useState(false);
  // The address changed on its own (Back, Clear): show its dates.
  useEffect(() => setDraft({ from: range.from, to: range.to }), [range.from, range.to]);
  const problem = rangeProblem(draft);
  const errorId = useId();
  const error = problem === "backwards" ? <T id="analytics.period.backwards">The first day must be on or before the last.</T>
    : problem === "too_long" ? <T id="analytics.period.too-long">Choose a period of 10 years or less.</T>
    // Said once they have left the dates: until then one may be half typed.
    : problem && left ? <T id="analytics.period.incomplete">Enter a first and a last day, from 2000 to 2099.</T>
    : null;
  const input = (key: keyof DateRange) => ({
    value: draft[key], min: EARLIEST_DAY, max: LATEST_DAY, "aria-invalid": Boolean(error), "aria-describedby": error ? errorId : undefined,
    onChange: ({ target }: { target: HTMLInputElement }) => {
      const next = { ...draft, [key]: target.value };
      setDraft(next);
      setLeft(false);
      if (!rangeProblem(next)) onChange(next);
    },
  });
  return (
    <span className="report-filters__dates" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setLeft(true); }}>
      <DateFilter label={<T id="analytics.period.from">From</T>} {...input("from")} />
      <DateFilter label={<T id="analytics.period.to">To</T>} {...input("to")} />
      {error && <span className="report-filters__error" id={errorId} role="alert">{error}</span>}
    </span>
  );
}
