import { useState } from "react";
import type { SimulatorProposal } from "../../../shared/pricing-simulator";
import { formatBusinessDate } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { useDebounced } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { formatFigure } from "../../components/reports/format";
import { ErrorText, FormField } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { pricingSimulatorApi } from "../../services/pricing-simulator";

// A lead can have several proposals, so each is told apart by its total too.
const describe = ({ name, title, client, date, totalCents }: SimulatorProposal) =>
  [name, title !== name && title, client, date && formatBusinessDate(date), totalCents !== null && formatFigure(totalCents, "money")].filter(Boolean).join(" · ");

// Picks a proposal by searching the server as you type, like the EventPicker.
export function ProposalPicker({ value, onChange }: { value: SimulatorProposal | null; onChange: (proposal: SimulatorProposal | null) => void }) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const found = useResource(["pricing-simulator", "proposals", term], () => pricingSimulatorApi.proposals(term), { reference: true, keepPrevious: true });
  const name = useCopy("analytics.pricing-simulator.proposal", "Proposal");
  const prompt = useCopy("analytics.pricing-simulator.choose-proposal", "Choose a proposal");
  const rows = found.data ?? [];
  const listed = value && !rows.some(({ id }) => id === value.id) ? [value, ...rows] : rows;
  return (
    <>
      <ErrorText message={found.error ?? ""} />
      <FormField label={<T id="analytics.pricing-simulator.proposal-label">Proposal *</T>}>
        <Dropdown aria-label={name} searchable onQueryChange={setSearch} value={value?.id ?? ""}
          options={[{ value: "", label: prompt }, ...listed.map((proposal) => ({ value: proposal.id, label: describe(proposal), text: `${describe(proposal)} ${proposal.contact}` }))]}
          onValueChange={(picked) => onChange(listed.find(({ id }) => id === picked) ?? null)} />
      </FormField>
    </>
  );
}
