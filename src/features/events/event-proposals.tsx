import type { Proposal } from "../../../shared/proposals";
import { formatCents } from "../../../shared/proposal-pricing";
import { T } from "../../app/copy";
import { rowOpenProps } from "../../components/shared";
import { ActiveProposalBadge, MakeActiveButton } from "../sales/active-proposal";
import { DeleteProposalButton } from "../sales/delete-proposal";
import { SalespersonName } from "./event-salesperson";
import "./event-proposals.css";

// A proposal of a lead, wherever its lead's proposals are listed: its title and
// salesperson, the Active chip or Make Active under them, its total and the
// trash can. The row, or its title, opens the proposal.
export function ProposalRow({
  proposal,
  onOpen,
  onDeleted,
  onActivated,
}: {
  proposal: Proposal;
  onOpen: () => void;
  onDeleted?: () => void;
  onActivated?: () => void;
}) {
  return (
    <li className="proposal-row proposal-row--openable" aria-label={proposal.title}
      {...rowOpenProps(onOpen)}>
      <span className="proposal-row-title">
        <button type="button" className="table-link proposal-row-open" onClick={onOpen}><strong>{proposal.title}</strong></button>
        <small><SalespersonName id={proposal.assignedSalesperson?.id ?? null} name={proposal.assignedSalesperson?.name} /></small>
        {proposal.active
          ? <span><ActiveProposalBadge /></span>
          : <MakeActiveButton proposal={proposal} onChanged={() => onActivated?.()} />}
      </span>
      <span className="proposal-row-side">
        <span className="proposal-row-total">
          {proposal.totalCents === null
            ? <T id="event-proposals.proposal-row.budget-not-set">Budget: Not Set</T>
            : <T id="event-proposals.proposal-row.budget" values={{ amount: formatCents(proposal.totalCents) }}>{"Budget: {amount}"}</T>}
        </span>
        {/* Shown only to whoever may delete it. */}
        <DeleteProposalButton icon proposal={proposal} onDeleted={() => onDeleted?.()} />
      </span>
    </li>
  );
}
