import { Navigate, useParams } from "react-router-dom";
import { leadPath } from "../../../shared/leads";
import { primaryProposal, proposalEditorPath } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { LoadingSkeleton, RecordLoadError } from "../../components/shared";
import { proposalsApi } from "../../services/proposals";

// /leads/:id/proposal opens the lead's proposal in the proposal editor: its
// primary proposal (the Active one, else the newest). The editor keeps the
// proposal's own address, so time there is credited to the proposal. A lead
// with no proposal goes back to the lead page.
export function LeadProposalRedirect() {
  const { id = "" } = useParams();
  const list = useResource(["lead-proposals", id, "open"], () => proposalsApi.listForLead(id));
  const lead = leadPath(id);
  if (list.error)
    return <RecordLoadError load={list} backTo={lead}
      trail={<TrailBackLink to={lead}><T id="lead-detail.proposal.back">← Lead</T></TrailBackLink>}
      title={<T id="lead-detail.proposal.no-access">You can't open this proposal</T>} />;
  if (!list.data) return <LoadingSkeleton />;
  const primary = primaryProposal(list.data);
  return <Navigate to={primary ? proposalEditorPath(primary.id) : lead} replace />;
}
