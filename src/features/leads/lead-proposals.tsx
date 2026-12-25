import type { ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import type { Lead } from "../../../shared/leads";
import { proposalPath } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { proposalsApi } from "../../services/proposals";
import { ProposalRow } from "../events/event-proposals";

// The lead's address for its proposal: the editor of its primary proposal.
export const leadProposalPath = (leadId: string) => `/leads/${encodeURIComponent(leadId)}/proposal`;

// The lead's proposals on the lead page: each one's total, salesperson and
// current version; a row opens that proposal's page.
export function LeadProposalsSection({ lead, createProposal, onLeadChanged }: {
  lead: Lead;
  // The Create Proposal button; null for someone who can't make one.
  createProposal: ReactNode;
  // Deleting or activating a proposal can move the lead.
  onLeadChanged: () => void;
}) {
  // P Creation drafts the lead's proposal, and proposals follow the lead's
  // salesperson: a change of either loads the rows again.
  const list = useResource(["lead-proposals", lead.id, lead.status, lead.assignedSalespersonId ?? ""], () =>
    proposalsApi.listForLead(lead.id),
  );
  const navigate = useNavigate();
  const title = <T id="lead-detail.proposal.heading">Proposals</T>;
  if (list.error) return <Section title={title}><ErrorText message={list.error} /></Section>;
  if (!list.data) return <LoadingSkeleton />;
  const changed = () => { list.reload(); onLeadChanged(); };
  return (
    <Section title={title} action={createProposal}>
      {list.data.length ? (
        <ul className="proposal-list">
          {list.data.map((proposal) => (
            <ProposalRow key={proposal.id} proposal={proposal} onOpen={() => navigate(proposalPath(proposal.id))}
              onDeleted={changed} onActivated={changed} />
          ))}
        </ul>
      ) : (
        <p className="muted"><T id="lead-detail.proposal.none">No proposal yet.</T></p>
      )}
    </Section>
  );
}
