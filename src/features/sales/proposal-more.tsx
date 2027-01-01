import { useRef, useState, type ReactNode } from "react";
import { isOutForSignature, type Signing } from "../../../shared/signatures";
import { proposalOptionsPath } from "../../../shared/proposal-options";
import { lostLeadRefusal, takesNewVersions, type ProposalDetail } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useNavigate } from "../../app/use-navigate";
import type { MoreItem } from "../../components/shared/record-header";
import { confirmDialog, showToast } from "../../components/shared";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { putToStorage } from "../../services/attachments";
import { proposalPdf } from "./proposal-pdf-view";
import { DeleteProposalDialog } from "./delete-proposal";
import { ProposalHistoryDialog } from "./proposal-history";

// The proposal page's More menu: Upload new version, greyed out with the reason
// while the lead is Lost, Send Again… once the current version was sent, Send
// for signature, greyed out with the reason while it can't go, Compare Options on
// a lead's proposal that has priced lines to copy, History, and Delete. One the
// viewer may never use is left out.
type ProposalMoreContext = {
  run: (change: () => Promise<ProposalDetail>) => Promise<boolean>;
  onDeleted: () => void;
  // Opens the Send Proposal dialog for a deliberate second email.
  onSendAgain?: () => void;
};

const askToSend = (p: ProposalDetail, signer: Signing["signer"]) => {
  const older = p.signatures.find((request) => isOutForSignature(request.status));
  return confirmDialog({
    title: <T id="proposal-page.send.title">Send for signature?</T>,
    body: <>
      <p><T id="proposal-page.send.to" values={{ number: p.currentVersion ?? "", name: signer.name, email: signer.email }}>{"DocuSign emails version {number} to {name} ({email}) to sign. The lead moves to Closed once it's signed."}</T></p>
      {older && <p><T id="proposal-page.send.replaces" values={{ number: older.versionNumber }}>{"Version {number}, which is still waiting to be signed, is voided."}</T></p>}
    </>,
    confirmLabel: <T id="proposal-page.send.confirm">Send</T>,
  });
};
// The current version's PDF, made ready to sign, goes to storage and from there
// to DocuSign.
async function sendForSignature(p: ProposalDetail) {
  const version = p.versions.find((each) => each.current)!;
  const { readyToSign } = await import("./signature-pdf");
  const { file, fields } = await readyToSign(await proposalPdf(version));
  const ticket = await proposalsApi.startSignature(p.id, { versionId: version.id, size: file.size, fields });
  await putToStorage(ticket.url, ticket.headers, file);
  return proposalsApi.sendSignature(p.id, ticket.id);
}

// Called with the page's other hooks; the function it returns gives the loaded
// proposal's More items, `extra` (the file picker and the dialogs, rendered
// beside More), `upload`, which opens the file picker for another button too, and
// `sending`, while a version is on its way to DocuSign.
export function useProposalMore() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sending, setSending] = useState(false);
  return (p: ProposalDetail, { run, onDeleted, onSendAgain }: ProposalMoreContext): { items: MoreItem[]; extra: ReactNode; upload: () => void; sending: boolean } => {
    const upload = () => fileInput.current?.click();
    const items: MoreItem[] = [];
    if (can("proposals.write"))
      items.push({ id: "upload", text: "Upload New Version", disabled: !takesNewVersions(p.leadStatus), hint: lostLeadRefusal,
        label: <T id="proposal-page.toolbar.upload-new-version">Upload New Version</T>, onSelect: upload });
    if (onSendAgain && can("proposals.write") && p.sentAt && p.currentVersion)
      items.push({ id: "send-again", text: "Send Again…", label: <T id="proposal-send.again">Send Again…</T>, onSelect: onSendAgain });
    const signing = p.signing;
    const send = async () => {
      if (!signing || !(await askToSend(p, signing.signer))) return;
      setSending(true);
      if (await run(() => sendForSignature(p)))
        showToast({ check: true, lead: <T id="proposal-page.send.done">Sent for signature</T>, text: signing.signer.name });
      setSending(false);
    };
    if (signing)
      items.push({ id: "send-for-signature", text: "Send for Signature", disabled: sending || signing.refusal !== null, hint: signing.refusal ?? undefined,
        label: <T id="proposal-page.toolbar.send-for-signature">Send for Signature</T>, onSelect: () => void send() });
    if (!p.eventId && p.versions.some((version) => version.current && version.structured))
      items.push({ id: "compare-options", text: "Compare Options", label: <T id="proposal-page.toolbar.compare-options">Compare Options</T>,
        onSelect: () => navigate(proposalOptionsPath(p.id)) });
    items.push({ id: "history", text: "History", label: <T id="proposal-history.open">History</T>, onSelect: () => setHistoryOpen(true) });
    if (p.canDelete)
      items.push({ id: "delete", text: "Delete", kind: "destructive", label: <T id="proposals.delete.button">Delete</T>, onSelect: () => setDeleting(true) });
    const extra = <>
      <input ref={fileInput} type="file" multiple hidden aria-label="Upload Version (.docx or PDF)"
        accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void run(() => uploadProposalVersion(p.id, files));
        }} />
      {historyOpen && <ProposalHistoryDialog proposal={p} onClose={() => setHistoryOpen(false)} />}
      {deleting && <DeleteProposalDialog proposal={p} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </>;
    return { items, extra, upload, sending };
  };
}
