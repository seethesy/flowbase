import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FileText, Plus } from "lucide-react";
import type { Lead } from "../../../shared/leads";
import { primaryProposal, proposalPath } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { ProposalForm, ProposalRow } from "../events/event-proposals";
import { leadTitle } from "./lead-shared";

// The lead's address for its proposal: the editor of its primary proposal.
export const leadProposalPath = (leadId: string) => `/leads/${encodeURIComponent(leadId)}/proposal`;

// The lead's proposals on the lead page: each one's status, total, salesperson
// and current version. Open proposal opens the primary one (the Active one,
// else the newest) in the proposal editor; a row opens that proposal's page.
// New proposal adds one to the lead.
export function LeadProposalsSection({ lead, onLeadChanged }: {
  lead: Lead;
  // Deleting or activating a proposal can move the lead.
  onLeadChanged: () => void;
}) {
  // P Creation drafts the lead's proposal, and proposals follow the lead's
  // salesperson: a change of either loads the rows again.
  const list = useResource(["lead-proposals", lead.id, lead.status, lead.assignedSalespersonId ?? ""], () =>
    proposalsApi.listForLead(lead.id),
  );
  const canWrite = usePermissions().can("proposals.write");
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const title = <T id="lead-detail.proposal.title">Proposal</T>;
  if (list.error) return <Section title={title}><ErrorText message={list.error} /></Section>;
  if (!list.data) return <LoadingSkeleton />;
  const changed = () => { list.reload(); onLeadChanged(); };
  const primary = primaryProposal(list.data);
  return (
    <Section title={title} action={
      <span className="page-actions">
        {canWrite && (
          <Button variant={primary ? "outline" : "default"} onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden />
            <T id="lead-detail.proposal.new">New proposal</T>
          </Button>
        )}
        {primary && (
          <Button asChild>
            <Link to={leadProposalPath(lead.id)}><FileText size={14} aria-hidden /><T id="lead-detail.proposal.open">Open proposal</T></Link>
          </Button>
        )}
      </span>
    }>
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
      {creating && (
        <ProposalForm
          heading={<T id="lead-detail.proposal.new">New proposal</T>}
          title={lead.eventName || leadTitle(lead)}
          onClose={() => setCreating(false)}
          onSave={async ({ files, ...input }, createdId) => {
            // The first version (.docx, PDF or both) may come with it. A
            // retry after a failed upload uploads to the proposal already made.
            const id = createdId ?? (await proposalsApi.create({ leadId: lead.id, ...input })).id;
            list.reload();
            if (files.length) await uploadProposalVersion(id, files).catch((cause: unknown) => {
              throw Object.assign(cause instanceof Error ? cause : new Error(String(cause)), { createdId: id });
            });
            setCreating(false);
            navigate(proposalPath(id));
          }}
        />
      )}
    </Section>
  );
}
