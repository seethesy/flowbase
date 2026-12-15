import { useState } from "react";
import { formatBusinessDate } from "../../../shared/time";
import type { ApprovalRequest } from "../../../shared/approvals";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Link } from "react-router-dom";
import { allPages } from "../../services/core";
import { approvalsApi } from "../../services/approvals";
import { useResource } from "../../app/useResource";
import { Button, EmptyState, LoadingSkeleton, PageHeader, ErrorText, RecordBubble } from "../../components/shared";
import { promptDialog } from "../../components/shared/dialog";
import { T } from "../../app/copy";
import { OrderTabs } from "./inventory-screen";

// Inventory › Order › Approvals: the requests waiting for the viewer's
// decision as a table (Request, From, Sent, Record, Approve / Reject), with an
// empty state when nothing waits. Reject asks why in a dialog.
export function ApprovalQueue() {
  const queue = useResource(["approval-queue"], () => allPages(approvalsApi.list));
  // "Edit, then approve": the approver's values by request and field.
  const [editing, setEditing] = useState<Record<string, Record<string, string>>>({});
  const [error, setError] = useState("");
  const decide = async (approval: ApprovalRequest, decision: "approve" | "reject") => {
    setError("");
    let reason = "";
    if (decision === "reject") {
      const asked = await promptDialog({
        title: <T id="approval-queue.reject.title" values={{ summary: approval.summary }}>{"Reject {summary}?"}</T>,
        input: { label: <T id="approval-queue.reject.reason">Reason</T>, ariaLabel: `Rejection reason for ${approval.summary}`, maxLength: 2000 },
        confirmLabel: <T id="approval-queue.approval-queue.reject">Reject</T>,
        cancelLabel: <T id="approval-queue.reject.cancel">Cancel</T>,
      });
      if (asked === null) return;
      reason = asked;
    }
    try {
      if (decision === "approve") await approvalsApi.approve(approval.id, "", editing[approval.id]);
      else await approvalsApi.reject(approval.id, reason);
      setEditing((current) => { const next = { ...current }; delete next[approval.id]; return next; });
      queue.reload();
    } catch (cause) { setError((cause as Error).message); }
  };
  const rows = queue.data ?? [];
  return <>
    <PageHeader pageKey="approvals.queue" title={<T id="approval-queue.approval-queue.approvals">Approvals</T>} subtitle={<T id="approval-queue.approval-queue.requests-waiting-for-your-decision">Requests waiting for your decision.</T>} />
    <OrderTabs current="approvals" />
    <ErrorText message={error} />
    <PageGrid pageKey="approvals.queue">
    <Block id="queue" name="Requests" h={24}>
    {queue.error ? <ErrorText message={queue.error} /> : queue.loading && !queue.data ? <LoadingSkeleton /> : !rows.length ? (
      <EmptyState
        title={<T id="approval-queue.empty.title">Nothing is waiting for your approval.</T>}
        description={<T id="approval-queue.empty.description">Order lists and profile changes that need you show up here.</T>} />
    ) : (
      <div className="table-scroll approval-queue">
        <table aria-label="Approval requests">
          <thead><tr>
            <th><T id="approval-queue.column.request">Request</T></th>
            <th><T id="approval-queue.column.from">From</T></th>
            <th><T id="approval-queue.column.sent">Sent</T></th>
            <th><T id="approval-queue.column.record">Record</T></th>
            <th><span className="sr-only"><T id="approval-queue.column.decide">Approve or reject</T></span></th>
          </tr></thead>
          <tbody>{rows.map((approval) => <ApprovalRow key={approval.id} approval={approval} edited={editing[approval.id]}
            onEdit={(values) => setEditing((current) => {
              if (values) return { ...current, [approval.id]: values };
              const next = { ...current }; delete next[approval.id]; return next;
            })}
            onDecide={(decision) => void decide(approval, decision)} />)}</tbody>
        </table>
      </div>
    )}
    </Block>
    </PageGrid>
  </>;
}

function ApprovalRow({ approval, edited, onEdit, onDecide }: {
  approval: ApprovalRequest;
  edited: Record<string, string> | undefined;
  onEdit: (values: Record<string, string> | null) => void;
  onDecide: (decision: "approve" | "reject") => void;
}) {
  const bio = approval.subjectType === "staff_proposal_bio" && approval.proposedChange;
  return <>
    <tr data-approval-id={approval.id}>
      <td>{approval.summary}</td>
      <td>{approval.requester
        ? <RecordBubble kind="person" id={approval.requester.id}>{approval.requester.name}</RecordBubble>
        : <T id="approval-queue.approval-queue.unknown-proposer">Unknown proposer</T>}</td>
      <td>{formatBusinessDate(approval.createdAt)}</td>
      <td>{approval.link ? <Link to={approval.link}><T id="approval-queue.approval-queue.view-record">View record</T></Link> : "—"}</td>
      <td>{approval.canDecide && <div className="approval-queue-actions">
        <Button onClick={() => onDecide("approve")}>
          {edited ? <T id="approval-queue.approval-queue.approve-edited">Approve edited</T> : <T id="approval-queue.approval-queue.approve">Approve</T>}
        </Button>
        {bio && !edited && (
          <Button variant="outline" onClick={() => onEdit({
            proposalTitle: String(approval.proposedChange?.proposalTitle?.to ?? ""),
            proposalBio: String(approval.proposedChange?.proposalBio?.to ?? ""),
          })}><T id="approval-queue.approval-queue.edit-then-approve">Edit, then approve</T></Button>
        )}
        <Button variant="outline" onClick={() => onDecide("reject")}><T id="approval-queue.approval-queue.reject">Reject</T></Button>
      </div>}</td>
    </tr>
    {/* a staff member's proposal title and bio, Now | Requested, under its row. */}
    {bio && <tr className="approval-queue-detail">
      <td colSpan={5}>
        <table className="approval-compare" aria-label={`Changes in ${approval.summary}`}>
          <thead><tr>
            <th />
            <th><T id="approval-queue.approval-queue.now">Now</T></th>
            <th><T id="approval-queue.approval-queue.requested">Requested</T></th>
          </tr></thead>
          <tbody>{(["proposalTitle", "proposalBio"] as const).map((field) => {
            const change = approval.proposedChange?.[field];
            const value = edited?.[field];
            return (
              <tr key={field}>
                <th scope="row">{field === "proposalTitle" ? <T id="approval-queue.approval-queue.proposal-title">Proposal title</T> : <T id="approval-queue.approval-queue.proposal-bio">Proposal bio</T>}</th>
                <td className="approval-compare-text">{String(change?.from ?? "") || "—"}</td>
                <td className="approval-compare-text">
                  {value === undefined ? (String(change?.to ?? "") || "—") : field === "proposalTitle" ? (
                    <input aria-label="Edited proposal title" maxLength={100} value={value}
                      onChange={(event) => onEdit({ ...edited, [field]: event.target.value })} />
                  ) : (
                    <textarea aria-label="Edited proposal bio" rows={4} maxLength={600} value={value}
                      onChange={(event) => onEdit({ ...edited, [field]: event.target.value })} />
                  )}
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </td>
    </tr>}
  </>;
}
