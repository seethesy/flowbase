import { Receipt } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LoadMore, useWholeList } from "../../app/paging";
import { EmptyState, ErrorText, LoadingSkeleton, PageHeader, TableScroll, RecordBubble } from "../../components/shared";
import { ApiRequestError } from "../../services/core";
import { documentsApi } from "../../services/documents";
import { leadsFinancialsApi } from "../../services/leads-financials";
import type { ContractListRow } from "../../../shared/contracts";
import { formatCents, scheduleKindLabels } from "../../../shared/payments";
import { proposalPath } from "../../../shared/proposals";
import { formatBusinessDate } from "../../../shared/time";

// An empty list says where its rows come from.
const fromProposals = <EmptyState title={<T id="leads.financials.empty">Signed proposals appear here</T>} icon={Receipt}
  action={{ label: <T id="leads.financials.empty-link">Go to Proposals</T>, to: "/proposals" }} />;

// The version recorded as the contract, also when its document has a newer one.
async function contractUrl({ documentId, attachmentId }: ContractListRow) {
  const document = documentId && await documentsApi.get(documentId).catch((error: unknown) => {
    // Gone, or on a record this person can't open.
    if (error instanceof ApiRequestError && error.status === 404) return null;
    throw error;
  });
  const url = document && document.versions.find((version) => version.id === attachmentId)?.url;
  if (!url) throw new Error("Contract file is unavailable.");
  return url;
}

export function ContractsPage() {
  const contracts = useWholeList(["contracts", "all"], leadsFinancialsApi.contracts);
  const [fileError, setFileError] = useState("");
  const openFile = async (row: ContractListRow) => {
    setFileError("");
    const tab = window.open("", "_blank");
    try {
      const url = await contractUrl(row);
      if (tab) { tab.opener = null; tab.location.href = url; }
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) { tab?.close(); setFileError((error as Error).message); }
  };
  return <>
    <PageHeader pageKey="leads.contracts" title={<T id="leads.contracts.title">Contracts</T>} />
    <PageGrid pageKey="leads.contracts"><Block id="list" name="Contracts" h={20}>
      <ErrorText message={contracts.error ?? fileError} />
      {!contracts.data ? !contracts.error && <LoadingSkeleton /> : <div className="table-card"><TableScroll><table>
        <thead><tr><th><T id="leads.contracts.event">Event</T></th><th><T id="leads.contracts.client">Client</T></th>
          <th><T id="leads.contracts.proposal">Proposal</T></th>
          <th><T id="leads.contracts.signed">Signed</T></th><th><T id="leads.contracts.file">Contract File</T></th>
          <th><T id="leads.contracts.addendums">Open Addendums</T></th></tr></thead>
        <tbody>{contracts.data.map((row) => <tr key={row.id}>
          <td><RecordBubble kind="event" id={row.eventId}>{row.eventTitle}</RecordBubble></td><td>{row.clientName ?? "—"}</td>
          <td><RecordBubble kind="proposal" id={row.proposalId} to={proposalPath(row.proposalId)}>{row.proposalTitle}</RecordBubble></td>
          <td>{formatBusinessDate(row.signedAt)}</td><td>{row.attachmentId ? <button type="button" onClick={() => void openFile(row)}><T id="leads.contracts.open-file">Open File</T></button> : "—"}</td>
          {/* record-link-ok: a count, not a name */}
          <td><Link to={`/events/${row.eventId}`}>{row.openAddendums}</Link></td>
        </tr>)}</tbody>
      </table></TableScroll>{contracts.complete && !contracts.data.length && fromProposals}</div>}
      <LoadMore list={contracts} />
    </Block></PageGrid>
  </>;
}

export function PaymentPage() {
  const payments = useWholeList(["payments", "all"], leadsFinancialsApi.payments);
  return <>
    <PageHeader pageKey="leads.payment" title={<T id="leads.payment.title">Payment</T>} />
    <PageGrid pageKey="leads.payment"><Block id="list" name="Payment" h={20}>
      <ErrorText message={payments.error} />
      {!payments.data ? !payments.error && <LoadingSkeleton /> :
        <div className="table-card"><TableScroll><table>
          <thead><tr><th><T id="leads.payment.event">Event</T></th><th><T id="leads.payment.client">Client</T></th>
            <th><T id="leads.payment.kind">Kind</T></th><th><T id="leads.payment.date">Due / Received</T></th>
            <th><T id="leads.payment.amount">Amount</T></th><th><T id="leads.payment.paid">Paid</T></th>
            <th><T id="leads.payment.balance">Balance</T></th></tr></thead>
          <tbody>{payments.data.map((row) => <tr key={`${row.type}:${row.id}`}>
            <td><RecordBubble kind="event" id={row.eventId} to={`/events/${row.eventId}?tab=financials`}>{row.eventTitle}</RecordBubble></td><td>{row.clientName ?? "—"}</td>
            <td>{row.kind ? scheduleKindLabels[row.kind] : <T id="leads.payment.received">Received</T>}</td>
            <td>{row.dueDate ? formatBusinessDate(row.dueDate) : "—"}</td><td>{formatCents(row.amountCents)}</td>
            <td>{formatCents(row.paidCents)}</td><td>{formatCents(row.balanceCents)}</td>
          </tr>)}</tbody>
        </table></TableScroll>{payments.complete && !payments.data.length && fromProposals}</div>}
      <LoadMore list={payments} />
    </Block></PageGrid>
  </>;
}
