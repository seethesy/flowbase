import { useState } from "react";
import { Calculator, RotateCcw } from "lucide-react";
import { notAllowed } from "../../../shared/analytics";
import type { FlowEvent } from "../../../shared/core-records";
import { maySimulatePricing, simulate, simulatorInputs, type PricingBaseline, type SimulatorInput, type SimulatorInputs, type SimulatorProposal } from "../../../shared/pricing-simulator";
import { formatBusinessDate } from "../../../shared/time";
import { joined, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useIgnoredFilters } from "../../components/reports/filter-notes";
import { ReportState, reportStatus, useSettled } from "../../components/reports/report-state";
import "../../components/reports/reports.css";
import { EmptyState, Section } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { pricingSimulatorApi } from "../../services/pricing-simulator";
import { EventPicker } from "../events/event-picker";
import { ProposalPicker } from "./proposal-picker";
import { OriginalInputs, sliderEnd, WhatIfInput } from "./simulator-inputs";
import { SimulatorResults } from "./simulator-results";

// What a job would make at another price, guest count or cost, beside what it
// makes now. A sandbox: it reads an event or a proposal to start from, keeps
// everything in this component, and has no request that writes.
const words = { none: null, counted: () => null };
const title = <T id="analytics.pricing-simulator.title">Pricing Simulator</T>;

export function PricingSimulator() {
  const { actor } = usePermissions();
  // It is about one event or proposal, whenever it is and whatever its type.
  useIgnoredFilters(title, ["period", "event_type"]);
  return (
    <Section title={title}>
      <div className="report">
        {actor && maySimulatePricing(actor) ? <Simulator /> : <ReportState status={notAllowed} words={words} />}
      </div>
    </Section>
  );
}

type Start = "event" | "proposal" | "typed";

function Simulator() {
  const { can } = usePermissions();
  const [start, setStart] = useState<Start>("event");
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const [proposal, setProposal] = useState<SimulatorProposal | null>(null);
  const startFrom = useCopy("analytics.pricing-simulator.start-from", "Start From");
  const internal = useCopy("analytics.pricing-simulator.internal", "internal");
  const starts = [
    { value: "event" as const, label: useCopy("analytics.pricing-simulator.start-event", "Event") },
    { value: "proposal" as const, label: useCopy("analytics.pricing-simulator.start-proposal", "Proposal") },
    { value: "typed" as const, label: useCopy("analytics.pricing-simulator.start-typed", "Typed Values") },
  ].filter(({ value }) => value !== "proposal" || can("proposals.read"));
  const picked = start === "event" ? event?.id : start === "proposal" ? proposal?.id : undefined;
  return (
    <>
      <p className="report-covers">
        <T id="analytics.pricing-simulator.hint">Try a price, guest count or cost before you change the real proposal.</T>{" "}
        <T id="analytics.pricing-simulator.sandbox">Nothing here is saved, and no proposal, price or cost changes.</T>
      </p>
      <div className="report-controls simulator-start">
        <div className="simulator-start__from">
          <span className="field-label" aria-hidden="true" data-copy-id="analytics.pricing-simulator.start-from">{startFrom}</span>
          <SegmentedControl quiet label={startFrom} value={start} options={starts} onChange={setStart} />
        </div>
        {start !== "typed" && (
          <div className="simulator-start__pick">
            {start === "event" ? <EventPicker value={event} onChange={setEvent} unavailable={(row) => (row.internal ? internal : null)} />
              : <ProposalPicker value={proposal} onChange={setProposal} />}
          </div>
        )}
      </div>
      {start === "typed" ? <Workbench key="typed" baseline={null} />
        // Another record starts over.
        : picked ? <FromRecord key={picked} kind={start} id={picked} />
        : <EmptyState icon={Calculator} title={start === "event" ? <T id="analytics.pricing-simulator.pick-event">Choose an event to start from its price, guests and costs.</T>
          : <T id="analytics.pricing-simulator.pick-proposal">Choose a proposal to start from its price, guests and costs.</T>} />}
    </>
  );
}

function FromRecord({ kind, id }: { kind: "event" | "proposal"; id: string }) {
  const load = useResource(["pricing-simulator", "baseline", kind, id], () => pricingSimulatorApi.baseline(kind, id));
  // Only a request with no answer yet has a state to show.
  const status = useSettled(reportStatus(load, () => ({ state: "value", value: 1, records: 1, leftOut: [] })));
  if (!load.data || status.state !== "value") return <ReportState status={status} words={words} />;
  return <Workbench baseline={load.data} />;
}

function Workbench({ baseline }: { baseline: PricingBaseline | null }) {
  // The originals typed here, the What If's own numbers, and the last number
  // typed in each What If box (its slider reaches it).
  const [typed, setTyped] = useState<Partial<SimulatorInputs>>({});
  const [changes, setChanges] = useState<Partial<SimulatorInputs>>({});
  const [reach, setReach] = useState<Partial<SimulatorInputs>>({});
  const original = Object.fromEntries(simulatorInputs.map((input) => [input, baseline?.inputs[input].value ?? typed[input] ?? null])) as SimulatorInputs;
  const whatIf: SimulatorInputs = { ...original, ...changes };
  const change = (input: SimulatorInput, value: number | null) => setChanges((now) => {
    const next = { ...now, [input]: value };
    // Back at the original, it follows it again.
    if (value === original[input]) delete next[input];
    return next;
  });
  const reset = () => {
    setChanges({});
    setReach({});
  };
  return (
    <>
      {baseline && <p className="simulator-record">{joined([baseline.name, baseline.date && formatBusinessDate(baseline.date)])}</p>}
      <OriginalInputs baseline={baseline} original={original} typed={typed} onType={(input, value) => {
        setTyped((now) => ({ ...now, [input]: value }));
        setReach((now) => ({ ...now, [input]: changes[input] }));
      }} />
      <div className="simulator-work">
        <fieldset className="simulator-what-if">
          <legend><T id="analytics.pricing-simulator.what-if">What If</T></legend>
          {simulatorInputs.map((input) => (
            <WhatIfInput key={input} input={input} value={whatIf[input]} end={sliderEnd(input, original[input], reach[input])} changed={input in changes}
              onSlide={(value) => change(input, value)}
              onType={(value) => {
                change(input, value);
                setReach((now) => ({ ...now, [input]: value }));
              }} />
          ))}
          <Button type="button" variant="outline" disabled={!Object.keys(changes).length} onClick={reset}>
            <RotateCcw size={14} aria-hidden="true" /><T id="analytics.pricing-simulator.reset">Reset to the Quote</T>
          </Button>
        </fieldset>
        <SimulatorResults original={simulate(original)} whatIf={simulate(whatIf)} />
      </div>
    </>
  );
}
