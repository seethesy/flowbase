import { useState, type ReactNode } from "react";
import { figureKinds } from "../../../shared/analytics";
import { noTargets, targetFigures, targetsInputSchema, type TargetFigure, type Targets } from "../../../shared/analytics-targets";
import { dollarsToCents } from "../../../shared/payments";
import { businessToday } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { FormDrawer, FormField } from "../../components/shared";
import { ErrorText } from "../../components/shared/error-text";
import { FormPlaceholder } from "../../components/shared/loading";
import { isStale } from "../../components/stale-reload";
import { Dropdown } from "../../components/ui/Dropdown";
import { analyticsApi } from "../../services/analytics";

const labels: Record<TargetFigure, ReactNode> = {
  revenue: <T id="analytics.targets.revenue">Revenue for the Year ($)</T>,
  profit: <T id="analytics.targets.profit">Profit for the Year ($)</T>,
  bookings: <T id="analytics.targets.bookings">Bookings for the Year</T>,
  margin: <T id="analytics.targets.margin">Margin (%)</T>,
  average_event_value: <T id="analytics.targets.average-event-value">Average Event Value ($)</T>,
};
// The yearly totals first, then the two that hold for any part of the year.
const order: readonly TargetFigure[] = ["revenue", "profit", "bookings", "margin", "average_event_value"];
const isMoney = (figure: TargetFigure) => figureKinds[figure] === "money";

// A year's targets as the form's text, and back: money is typed in dollars, and
// an empty box is no target. NaN is a box that holds no number.
type Typed = Record<TargetFigure, string>;
function typedOf(loaded: Targets, year: number): Typed {
  const targets = loaded.years[year] ?? noTargets;
  const write = (figure: TargetFigure, value: number | null) => (value === null ? "" : String(isMoney(figure) ? value / 100 : value));
  return Object.fromEntries(targetFigures.map((figure) => [figure, write(figure, targets[figure])])) as Typed;
}
function read(figure: TargetFigure, text: string): number | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  return isMoney(figure) ? dollarsToCents(cleaned) ?? Number.NaN : Number(cleaned.replace(/[,%]/g, ""));
}

// One year's targets, for an Admin. A save from a copy someone has changed since
// is refused, and the form starts again from the current one.
export function TargetsForm({ year: first, onClose, onSaved }: { year: number; onClose: () => void; onSaved: () => void }) {
  const load = useResource(["analytics", "targets"], analyticsApi.targets, { skipOutdated: true });
  const [year, setYear] = useState(first);
  // What was typed, over the copy it was typed on.
  const [edit, setEdit] = useState<{ on: Targets; typed: Typed } | null>(null);
  const [problem, setProblem] = useState<{ figure?: TargetFigure; text: ReactNode } | null>(null);
  const yearLabel = useCopy("analytics.targets.year", "Year");
  const on = edit?.on ?? load.data;
  const typed = edit?.typed ?? (on && typedOf(on, year));
  const today = Number(businessToday().slice(0, 4));
  const years = [...new Set([first, today - 1, today, today + 1, ...Object.keys(on?.years ?? {}).map(Number)])].sort((a, b) => a - b);

  const save = async () => {
    if (!on || !typed) return;
    const values = Object.fromEntries(targetFigures.map((figure) => [figure, read(figure, typed[figure])])) as Record<TargetFigure, number | null>;
    const parsed = targetsInputSchema.safeParse({ ...values, updatedAt: on.updatedAt });
    if (!parsed.success) {
      const { path: [box], message } = parsed.error.issues[0];
      const figure = targetFigures.find((each) => each === box)!;
      setProblem({ figure, text: <>{labels[figure]}: {Number.isNaN(values[figure]) ? <T id="analytics.targets.not-a-number">Enter a number, or leave it empty for no target.</T> : message}</> });
      return;
    }
    setProblem(null);
    try {
      await analyticsApi.saveTargets(year, parsed.data);
      onSaved();
    } catch (cause) {
      setProblem({ text: (cause as Error).message });
      if (!isStale(cause)) return;
      setEdit(null);
      load.reload();
    }
  };
  return (
    <FormDrawer onClose={onClose} onSubmit={save} error={problem?.text} saveDisabled={!on}
      title={<T id="analytics.targets.title">Set Targets</T>}
      description={<T id="analytics.targets.about">For every event type together. Revenue, profit and bookings are for the whole year: each month's share follows last year's, or its days with nothing last year to follow. Leave a box empty for no target.</T>}
      saveLabel={<T id="analytics.targets.save">Save Targets</T>} cancelLabel={<T id="analytics.targets.cancel">Cancel</T>}>
      <FormField label={<T id="analytics.targets.year">Year</T>}
        hint={edit && <T id="analytics.targets.year-held">Save or cancel to choose another year.</T>}>
        <Dropdown aria-label={yearLabel} disabled={Boolean(edit)} value={String(year)} onValueChange={(next) => { setYear(Number(next)); setProblem(null); }}
          options={years.map((each) => ({ value: String(each), label: String(each) }))} />
      </FormField>
      {!typed ? (load.error ? <ErrorText message={load.error} /> : <FormPlaceholder fields={order.length} />) : order.map((figure) => (
        <FormField key={figure} label={labels[figure]}>
          <input inputMode={figure === "bookings" ? "numeric" : "decimal"} autoComplete="off" value={typed[figure]} aria-invalid={problem?.figure === figure || undefined}
            onChange={({ target }) => setEdit({ on: on!, typed: { ...typed, [figure]: target.value } })} />
        </FormField>
      ))}
    </FormDrawer>
  );
}
