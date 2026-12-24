import type { ReactNode } from "react";
import { changeBetween, type Answer } from "../../../shared/analytics";
import { simulatorResults, type Outcome, type SimulatorOutcomes, type SimulatorResult } from "../../../shared/pricing-simulator";
import { T, useCopy } from "../../app/copy";
import { describeChange, formatFigure, type Unit } from "../../components/reports/format";

// What the Pricing Simulator works out: the What If's profit, then every result
// of the original and the What If side by side.

const results: Record<SimulatorResult, { name: ReactNode; unit: Unit }> = {
  revenue: { name: <T id="analytics.pricing-simulator.revenue">Revenue</T>, unit: "money" },
  variableCost: { name: <T id="analytics.pricing-simulator.variable-cost">Variable Cost</T>, unit: "money" },
  fixedCost: { name: <T id="analytics.pricing-simulator.fixed-cost">Fixed Cost</T>, unit: "money" },
  profit: { name: <T id="analytics.pricing-simulator.profit">Profit</T>, unit: "money" },
  margin: { name: <T id="analytics.pricing-simulator.margin">Margin</T>, unit: "percent" },
  profitPerGuest: { name: <T id="analytics.pricing-simulator.profit-per-guest">Profit per Guest</T>, unit: "unit_price" },
};
const needs: Record<Extract<Outcome, { value: null }>["needs"], ReactNode> = {
  price: <T id="analytics.pricing-simulator.needs-price">Needs a price</T>,
  guests: <T id="analytics.pricing-simulator.needs-guests">Needs a guest count</T>,
  variable: <T id="analytics.pricing-simulator.needs-variable">Needs a variable cost</T>,
  fixed: <T id="analytics.pricing-simulator.needs-fixed">Needs a fixed cost</T>,
  revenue: <T id="analytics.pricing-simulator.needs-revenue">Needs revenue</T>,
};

const answer = (value: number): Answer => ({ state: "value", value, records: 1, leftOut: [] });
// "+$360 (+14.4%)"; null when they are the same or one of them isn't known.
function changeOf(result: SimulatorResult, now: Outcome, before: Outcome): string | null {
  if (now.value === null || before.value === null || now.value === before.value) return null;
  const { unit } = results[result];
  return describeChange(changeBetween(unit === "percent" ? "percent" : "money", answer(now.value), answer(before.value)), unit);
}
const write = (result: SimulatorResult, outcome: Outcome): ReactNode =>
  outcome.value === null ? <span className="simulator-needs">{needs[outcome.needs]}</span> : formatFigure(outcome.value, results[result].unit);

export function SimulatorResults({ original, whatIf }: { original: SimulatorOutcomes; whatIf: SimulatorOutcomes }) {
  const label = useCopy("analytics.pricing-simulator.results", "Original and What If results");
  const change = changeOf("profit", whatIf.profit, original.profit);
  const profit = write("profit", whatIf.profit);
  return (
    <div className="simulator-results">
      <div className="simulator-profit" aria-hidden="true">
        <span className="report-stat__label"><T id="analytics.pricing-simulator.what-if-profit">What If Profit</T></span>
        <strong className="report-number">{profit}</strong>
        {change && <span>{change}</span>}
      </div>
      {/* The one line read out as an input changes; the table is there to be read. */}
      <p className="sr-only" aria-live="polite">
        {whatIf.profit.value === null ? <T id="analytics.pricing-simulator.said-unknown" values={{ needs: profit }}>{"The What If profit can't be worked out: {needs}."}</T>
          : change ? <T id="analytics.pricing-simulator.said-changed" values={{ profit, change }}>{"The What If profit is {profit}, {change} from the original."}</T>
          : <T id="analytics.pricing-simulator.said" values={{ profit }}>{"The What If profit is {profit}."}</T>}
      </p>
      <table className="simulator-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col"><T id="analytics.pricing-simulator.result">Result</T></th>
            <th scope="col" data-numeric="true"><T id="analytics.pricing-simulator.original">Original</T></th>
            <th scope="col" data-numeric="true"><T id="analytics.pricing-simulator.what-if">What If</T></th>
          </tr>
        </thead>
        <tbody>
          {simulatorResults.map((result) => {
            const moved = changeOf(result, whatIf[result], original[result]);
            return (
              <tr key={result} data-result={result}>
                <th scope="row">{results[result].name}</th>
                <td data-numeric="true">{write(result, original[result])}</td>
                <td data-numeric="true"><strong>{write(result, whatIf[result])}</strong>{moved && <> <span className="simulator-change">{moved}</span></>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
