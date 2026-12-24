import { APP_EMAIL_METHOD, APP_EMAIL_METHOD_LABEL } from "../../../shared/client-emails";
import { pipelineLabels, type PipelineStatus } from "../../../shared/pipeline";
import type { Proposal, ProposalDetail, ProposalVersion } from "../../../shared/proposals";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { LabelT, T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AppDialog, Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { proposalsApi } from "../../services/proposals";
import { ChangeLog, type ChangeLogEntry } from "./document-page";
import "./proposal-history.css";

// The proposal page's More › History: every version with its files, which open in
// a new tab, when it was sent, and the proposal's change log. The page itself
// shows only the current version.
export function ProposalHistoryDialog({ proposal, onClose }: { proposal: Pick<Proposal, "id" | "title">; onClose: () => void }) {
  return (
    <AppDialog open size="md" onClose={onClose}
      title={<T id="proposal-history.title" values={{ title: proposal.title }}>{"History of {title}"}</T>}
      actions={<Button variant="outline" onClick={onClose}><T id="proposal-history.close">Close</T></Button>}>
      <ProposalHistory id={proposal.id} />
    </AppDialog>
  );
}

function ProposalHistory({ id }: { id: string }) {
  const detail = useResource(["proposal", id], () => proposalsApi.get(id), {
    // Download links expire; renew them before they do.
    expiresAt: (data) => data.urlsExpireAt,
  });
  if (detail.error) return <ErrorText message={detail.error} />;
  if (!detail.data) return <LoadingSkeleton />;
  const p = detail.data;
  return (
    <div className="proposal-history">
      <h3><T id="proposal-history.versions">Versions</T></h3>
      {p.versions.length ? (
        <ul className="proposal-history-versions" aria-label="Versions">
          {p.versions.map((version) => <VersionRow key={version.id} version={version} />)}
        </ul>
      ) : <p className="muted"><T id="proposal-history.no-versions">No versions yet.</T></p>}
      <h3><T id="proposal-history.change-log">Change log</T></h3>
      <ChangeLog entries={changeLogEntries(p)} />
    </div>
  );
}

function VersionRow({ version }: { version: ProposalVersion }) {
  return (
    <li>
      <strong>
        <T id="proposal-history.version" values={{ number: version.number }}>{"Version {number}"}</T>
        {version.current && <T id="proposal-history.current">{" (current)"}</T>}
      </strong>
      {[version.docx, version.pdf].map((file) => file && (
        <a key={file.url} href={file.url} target="_blank" rel="noreferrer">{file.fileName}</a>
      ))}
      <small>
        {version.uploadedBy?.name || <T id="proposal-history.someone">Someone</T>} · {formatBusinessDateTime(version.uploadedAt)}
        {version.sentAt && <> · <T id="proposal-history.sent" values={{ date: formatBusinessDate(version.sentAt), method: sentMethodLabel(version.sentMethod) }}>{"Sent {date} by {method}"}</T></>}
      </small>
    </li>
  );
}

const sentMethodLabel = (method: string | null) =>
  method === "google_docs" ? "Google Docs" : method === "docusign" ? "DocuSign"
    : method === APP_EMAIL_METHOD ? APP_EMAIL_METHOD_LABEL : method || "other";

// The statuses it had while proposals had their own, with its versions' field
// changes, in one list.
function changeLogEntries(p: ProposalDetail): ChangeLogEntry[] {
  return [
    ...p.history.map((change) => ({
      id: change.id, at: change.at, who: change.actor?.name ?? null,
      text: change.from
        ? <><T id="proposal-history.status">{"Status: "}</T><PastStatus status={change.from} /> → <PastStatus status={change.to} />{change.reason && ` · ${change.reason}`}</>
        : <T id="proposal-history.created-in" values={{ status: <PastStatus status={change.to} /> }}>{"Created in {status}"}</T>,
    })),
    ...p.changeLog.map((change) => ({
      id: change.id, at: change.at, who: change.actor?.name ?? null,
      text: <><T id="proposal-history.changed-in" values={{ number: p.versions.find((version) => version.id === change.versionId)?.number ?? "" }}>{"Version {number}: "}</T>{change.path}: {JSON.stringify(change.oldValue)} → {JSON.stringify(change.newValue)}</>,
    })),
  ];
}

function PastStatus({ status }: { status: string }) {
  const label = pipelineLabels[status as PipelineStatus];
  return label ? <LabelT id="labels.pipeline-status" value={status}>{label}</LabelT> : <>{status}</>;
}
