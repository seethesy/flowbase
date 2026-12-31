import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { type EnvelopeStatus, type SignatureRequest } from "../../../shared/signatures";
import type { ProposalDetail } from "../../../shared/proposals";
import { formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";

// Where a proposal's signing stands, over the document: each time it was sent,
// newest first, with when it was sent, viewed, signed, declined or voided.

const statusNames: Record<EnvelopeStatus, ReactNode> = {
  sent: <T id="proposal-page.signature.sent">Sent</T>,
  delivered: <T id="proposal-page.signature.viewed">Viewed</T>,
  completed: <T id="proposal-page.signature.signed">Signed</T>,
  declined: <T id="proposal-page.signature.declined">Declined</T>,
  voided: <T id="proposal-page.signature.voided">Voided</T>,
};
const tones: Record<EnvelopeStatus, string> = { sent: "info", delivered: "info", completed: "success", declined: "warning", voided: "neutral" };

function Request({ request }: { request: SignatureRequest }) {
  return (
    <li>
      <span className="proposal-signature__what">
        <span className={`badge ${tones[request.status]}`} data-testid="signature-status">{statusNames[request.status]}</span>
        <T id="proposal-page.signature.request" values={{ number: request.versionNumber, name: request.signerName }}>{"Version {number} for signature by {name}"}</T>
        {request.signedUrl && <a className="tap-target" href={request.signedUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /><T id="proposal-page.signature.open-signed">Open Signed PDF</T></a>}
      </span>
      <small>
        {request.history.map((step, index) => <span key={step.status}>{index > 0 && " · "}{statusNames[step.status]} {formatBusinessDateTime(step.at)}</span>)}
      </small>
    </li>
  );
}

export function SignatureStatus({ proposal, sending }: { proposal: ProposalDetail; sending: boolean }) {
  const [latest] = proposal.signatures;
  const current = proposal.versions.find((version) => version.current);
  // The client has, or had, a version that isn't the one shown.
  const outdated = latest && !["declined", "voided"].includes(latest.status) && latest.versionId !== current?.id;
  if (!latest && !sending) return null;
  return (
    <section className="proposal-signature" aria-label="Signature">
      {sending && <p role="status"><T id="proposal-page.signature.sending">Sending for signature…</T></p>}
      {outdated && <p className="proposal-signature__notice">
        <T id="proposal-page.signature.outdated" values={{ number: latest.versionNumber }}>{"Version {number}, the one sent for signature, isn't the active version."}</T>
      </p>}
      {latest && <ul>{proposal.signatures.map((request) => <Request key={request.id} request={request} />)}</ul>}
    </section>
  );
}
