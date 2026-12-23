import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import type { Lead } from "../../../shared/leads";
import { proposalPath } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { ProposalForm, ProposalRow } from "../events/event-proposals";
import { leadEventTitle } from "./lead-shared";

// The lead's address for its proposal: the editor of its primary proposal.
export const leadProposalPath = (leadId: string) => `/leads/${encodeURIComponent(leadId)}/proposal`;

// Create Proposal: the Proposals card's main button, quieter in At a glance.
export function CreateProposalButton({ onClick, variant }: { onClick: () => void; variant?: "outline" }) {
  return (
    <Button variant={variant} onClick={onClick}>
      <Plus size={14} aria-hidden />
      <T id="lead-detail.proposal.create">Create Proposal</T>
    </Button>
  );
}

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

// The Create Proposal form. A proposal it makes opens in place of this page.
export function NewLeadProposal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <ProposalForm
      heading={<T id="lead-detail.proposal.create">Create Proposal</T>}
      title={leadEventTitle(lead)}
      onClose={onClose}
      onSave={async ({ files, ...input }, createdId) => {
        // The first version (.docx, PDF or both) may come with it. A
        // retry after a failed upload uploads to the proposal already made.
        const id = createdId ?? (await proposalsApi.create({ leadId: lead.id, ...input })).id;
        if (files.length) await uploadProposalVersion(id, files).catch((cause: unknown) => {
          throw Object.assign(cause instanceof Error ? cause : new Error(String(cause)), { createdId: id });
        });
        onClose();
        navigate(proposalPath(id));
      }}
    />
  );
}
