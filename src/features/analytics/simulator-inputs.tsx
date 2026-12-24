import { useId, useState, type CSSProperties, type ReactNode } from "react";
import {
  inputProblem,
  simulatorInputs,
  type BaselineGap,
  type BaselineSource,
  type InputProblem,
  type PricingBaseline,
  type SimulatorInput,
  type SimulatorInputs,
} from "../../../shared/pricing-simulator";
import { T, useCopy } from "../../app/copy";
import { formatFigure, type Unit } from "../../components/reports/format";

// The Pricing Simulator's two sets of inputs: the original, filled in from a
// record or typed, and the What If sliders beside it.

const inputNames: Record<SimulatorInput, ReactNode> = {
  price: <T id="analytics.pricing-simulator.price">Price Per Guest</T>,
  guests: <T id="analytics.pricing-simulator.guests">Guests</T>,
  variable: <T id="analytics.pricing-simulator.variable">Variable Cost Per Guest</T>,
  fixed: <T id="analytics.pricing-simulator.fixed">Fixed Cost</T>,
};
const units: Record<SimulatorInput, Unit> = { price: "unit_price", guests: "count", variable: "unit_price", fixed: "unit_price" };

// ---- What is wrong with an input, or missing from the record -----------------

const empty: Record<SimulatorInput, ReactNode> = {
  price: <T id="analytics.pricing-simulator.enter-price">Enter a price</T>,
  guests: <T id="analytics.pricing-simulator.enter-guests">Enter a guest count above zero</T>,
  variable: <T id="analytics.pricing-simulator.enter-variable">Enter a variable cost</T>,
  fixed: <T id="analytics.pricing-simulator.enter-fixed">Enter a fixed cost</T>,
};
const problems: Record<Exclude<InputProblem, "empty">, ReactNode> = {
  not_above_zero: empty.guests,
  not_whole: <T id="analytics.pricing-simulator.whole-guests">Enter a whole number of guests</T>,
  negative: <T id="analytics.pricing-simulator.not-negative">Enter $0 or more</T>,
  too_large: <T id="analytics.pricing-simulator.too-large">Enter a smaller number</T>,
};
function problemOf(input: SimulatorInput, value: number | null): ReactNode {
  const problem = inputProblem(input, value);
  return problem && (problem === "empty" ? empty[input] : problems[problem]);
}

const sources: Record<BaselineSource, ReactNode> = {
  event_guests: <T id="analytics.pricing-simulator.from-event-guests">The event's guest count</T>,
  lead_guests: <T id="analytics.pricing-simulator.from-lead-guests">The lead's guest count</T>,
  event_revenue: <T id="analytics.pricing-simulator.from-revenue">The event's revenue divided by its guests</T>,
  proposal_total: <T id="analytics.pricing-simulator.from-total">The proposal's total, with its taxes and fees, divided by its guests</T>,
  recorded_costs: <T id="analytics.pricing-simulator.from-recorded">The event's recorded Food and Drinks costs divided by its guests</T>,
  recipe_costs: <T id="analytics.pricing-simulator.from-recipes">The recipe costs of the dishes on its menu, drinks not included</T>,
};
const sourceOf = (input: SimulatorInput, from: BaselineSource) =>
  input === "fixed" ? <T id="analytics.pricing-simulator.from-recorded-fixed">The event's other recorded costs</T> : sources[from];

const gaps: Record<Exclude<BaselineGap, "costs_not_recorded">, ReactNode> = {
  no_guests: <T id="analytics.pricing-simulator.no-guests">It can't be worked out without a guest count. Type it in.</T>,
  no_total: <T id="analytics.pricing-simulator.no-total">There is no total to take a price from yet. Type it in.</T>,
  no_dishes: <T id="analytics.pricing-simulator.no-dishes">There are no dishes on its menu to cost. Type it in.</T>,
  menu_not_reviewed: <T id="analytics.pricing-simulator.menu-not-reviewed">Its menu hasn't been reviewed yet, so its dishes aren't known. Type it in.</T>,
  dish_not_costed: <T id="analytics.pricing-simulator.dish-not-costed">Not every dish on its menu has a recipe cost. Type it in.</T>,
  servings_not_planned: <T id="analytics.pricing-simulator.servings-not-planned">Not every dish on its menu has planned servings. Type it in.</T>,
};
function gapOf(input: SimulatorInput, gap: BaselineGap, kind: PricingBaseline["kind"]): ReactNode {
  if (gap === "costs_not_recorded")
    return kind === "event" ? <T id="analytics.pricing-simulator.no-event-costs">This event's fixed costs aren't recorded. Type them in.</T>
      : <T id="analytics.pricing-simulator.no-proposal-costs">This proposal's fixed costs aren't recorded. Type them in.</T>;
  if (gap === "no_guests" && input === "guests")
    return kind === "event" ? <T id="analytics.pricing-simulator.no-event-guests">This event has no guest count. Type it in.</T>
      : <T id="analytics.pricing-simulator.no-proposal-guests">This proposal has no guest count. Type it in.</T>;
  return gaps[gap];
}

// ---- A number box --------------------------------------------------------------

// Cents behind, dollars in the box; guests are the number itself.
const scaleOf = (input: SimulatorInput) => (input === "guests" ? 1 : 100);
const written = (input: SimulatorInput, value: number | null) => {
  if (value === null) return "";
  const shown = value / scaleOf(input);
  return input === "guests" || Number.isInteger(shown) ? String(shown) : shown.toFixed(2);
};
const read = (input: SimulatorInput, text: string) => {
  const number = text.trim() === "" ? Number.NaN : Number(text);
  if (Number.isNaN(number)) return null;
  return input === "guests" ? number : Math.round(number * 100);
};

type BoxProps = {
  input: SimulatorInput; value: number | null; onChange: (value: number | null) => void;
  id?: string; "aria-labelledby"?: string; "aria-describedby"?: string; "aria-invalid"?: boolean;
};
function NumberBox({ input, value, onChange, ...names }: BoxProps) {
  // What is being typed stays as typed ("22.50") while it is still the value. A
  // number typed only as far as its point ("22.") reads as empty and bad input:
  // the last whole one counts until the next digit.
  const [draft, setDraft] = useState<{ text: string; unfinished: boolean } | null>(null);
  const kept = draft && (draft.unfinished || read(input, draft.text) === value);
  return (
    <span className="simulator-box">
      <input {...names} type="number" inputMode={input === "guests" ? "numeric" : "decimal"} min={0} step={input === "guests" ? 1 : "any"}
        value={kept ? draft.text : written(input, value)} onBlur={() => setDraft(null)}
        onChange={({ target }) => {
          const unfinished = target.validity.badInput;
          setDraft({ text: target.value, unfinished });
          if (!unfinished) onChange(read(input, target.value));
        }} />
      {input !== "guests" && <span className="simulator-box__unit" aria-hidden="true">$</span>}
    </span>
  );
}

// ---- The original --------------------------------------------------------------

// The four numbers the What If is compared with. The ones the record gives are
// text; the rest are boxes that set the original itself.
export function OriginalInputs({ baseline, original, typed, onType }: {
  // Null when every value is typed.
  baseline: PricingBaseline | null;
  original: SimulatorInputs;
  typed: Partial<SimulatorInputs>;
  onType: (input: SimulatorInput, value: number | null) => void;
}) {
  const id = useId();
  return (
    <fieldset className="simulator-original">
      <legend><T id="analytics.pricing-simulator.original">Original</T></legend>
      {!baseline && <p className="simulator-help"><T id="analytics.pricing-simulator.type-original">Type the numbers to compare with here. The What If sliders start from them and never change them.</T></p>}
      <div className="simulator-original__inputs">
        {simulatorInputs.map((input) => {
          const known = baseline?.inputs[input];
          const [box, note] = [`${id}-${input}`, `${id}-${input}-note`];
          if (known && known.value !== null)
            return (
              <div className="simulator-field" key={input}>
                <span className="simulator-field__name">{inputNames[input]}</span>
                <strong>{formatFigure(known.value, units[input])}</strong>
                <span className="simulator-help">{sourceOf(input, known.from)}</span>
              </div>
            );
          // Said once they have typed something: an untouched box isn't a mistake.
          const problem = input in typed ? problemOf(input, original[input]) : null;
          const gap = known && baseline ? gapOf(input, known.missing, baseline.kind) : null;
          return (
            <div className="simulator-field" key={input}>
              <label className="simulator-field__name" htmlFor={box}>{inputNames[input]}</label>
              <NumberBox input={input} value={original[input]} onChange={(value) => onType(input, value)}
                id={box} aria-invalid={Boolean(problem)} aria-describedby={problem || gap ? note : undefined} />
              {problem ? <span className="simulator-error" id={note} role="alert">{problem}</span> : gap && <span className="simulator-help" id={note}>{gap}</span>}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

// ---- What If -------------------------------------------------------------------

// A slider's step, where it ends with no original to go by, and what its end is
// rounded up to. In cents, but for guests.
const sliders: Record<SimulatorInput, { step: number; end: number; round: number }> = {
  price: { step: 100, end: 10_000, round: 1_000 },
  guests: { step: 1, end: 200, round: 10 },
  variable: { step: 25, end: 5_000, round: 500 },
  fixed: { step: 2_500, end: 100_000, round: 10_000 },
};
// A slider runs from zero to about twice the original, or to the last number
// typed past that. Dragging changes neither, so the scale holds still under it.
export function sliderEnd(input: SimulatorInput, original: number | null, typed: number | null | undefined) {
  const { end, round } = sliders[input];
  const usable = (value: number | null | undefined) => (typeof value === "number" && !inputProblem(input, value) ? value : 0);
  return Math.ceil(Math.max(usable(original) * 2 || end, usable(typed)) / round) * round;
}

// One What If input: a slider and a box that hold the same number.
export function WhatIfInput({ input, value, end, changed, onSlide, onType }: {
  input: SimulatorInput;
  value: number | null;
  end: number;
  // Set here, so what is wrong with it is said here and not at the original.
  changed: boolean;
  onSlide: (value: number) => void;
  onType: (value: number | null) => void;
}) {
  const id = useId();
  const nothing = useCopy("analytics.pricing-simulator.empty", "Empty");
  const problem = changed ? problemOf(input, value) : null;
  const names = { "aria-invalid": Boolean(problem), "aria-describedby": problem ? `${id}-problem` : undefined };
  return (
    <div className="simulator-slider">
      <label className="simulator-field__name" id={`${id}-name`} htmlFor={id}>{inputNames[input]}</label>
      <input {...names} type="range" id={id} min={0} max={end} step={sliders[input].step} value={value ?? 0}
        style={{ "--filled": `${Math.min(100, Math.max(0, ((value ?? 0) / end) * 100))}%` } as CSSProperties}
        aria-valuetext={value === null ? nothing : formatFigure(value, units[input])} onChange={({ target }) => onSlide(Number(target.value))} />
      <NumberBox {...names} input={input} value={value} onChange={onType} aria-labelledby={`${id}-name`} />
      {problem && <span className="simulator-error" id={`${id}-problem`} role="alert">{problem}</span>}
    </div>
  );
}
