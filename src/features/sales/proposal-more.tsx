import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { mayGenerateBeoFrom } from "../../../shared/beo-from-proposal";
import { proposalUploadRefusal, uploadableProposalStages, type ProposalDetail, type ProposalStage } from "../../../shared/proposals";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText, FormField } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { approvalsApi } from "../../services/approvals";
import { ApiRequestError } from "../../services/core";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { downloadProposal } from "../documents/export/proposal-export";
import { DeleteProposalDialog } from "./delete-proposal";
import { ProposalReview } from "./proposal-review";

// The proposal page's More menu. It holds what the removed Review,
// Stage history and Stage and booking cards did besides the status: Record
// addendum sent, Generate BEO, approval (request or approve), Upload new
// version, Download, New from template and Delete. An action the proposal
// can't take yet is listed greyed out, with the reason as its tooltip;
// one the viewer may never take is left out.
export const proposalMoreActions = ["addendum", "generate-beo", "approval", "upload", "download", "new-from-template", "delete"] as const;
type MoreAction = (typeof proposalMoreActions)[number];

export function ProposalMoreMenu({ proposal: p, eventTitle, run, onChanged, onDeleted, setError }: {
  proposal: ProposalDetail;
  eventTitle: string;
  run: (change: () => Promise<ProposalDetail>) => Promise<boolean>;
  onChanged: () => void;
  onDeleted: () => void;
  setError: (message: string) => void;
}) {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<"addendum" | "review" | "delete" | null>(null);
  const canWrite = can("proposals.write");
  const current = p.versions.find((version) => version.current);
  const mayUpload = (uploadableProposalStages as readonly ProposalStage[]).includes(p.stage);
  const pending = p.approval?.status === "pending";
  const approver = pending && can("proposals.approve");
  const addendumChanges = p.changeLog.filter((change) => change.versionId === current?.id);
  const mayAddendum = p.approval?.status === "approved" && Boolean(p.sentAt) && addendumChanges.length > 0;

  const generateBeo = async () => {
    setError("");
    try {
      const beo = await proposalsApi.generateBeo(p.id);
      navigate(`/events/${p.eventId}/beo/${beo.id}`);
    } catch (cause) {
      // An unreviewed version goes to its review first.
      if (cause instanceof ApiRequestError && cause.code === "MAPPING_REQUIRED") setOpen("review");
      setError((cause as Error).message);
    }
  };
  const approve = async () => {
    if (!p.approval) return;
    setError("");
    try {
      await approvalsApi.approve(p.approval.id);
      onChanged();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const act = (action: MoreAction) => {
    if (action === "addendum") return setOpen("addendum");
    if (action === "generate-beo") return void generateBeo();
    if (action === "approval") return approver ? void approve() : setOpen("review");
    if (action === "upload") {
      if (!mayUpload) return setError(proposalUploadRefusal(p.stage));
      return fileInput.current?.click();
    }
    if (action === "download" && current)
      return void downloadProposal({ eventTitle, version: current.number, docx: current.docx, pdf: current.pdf }, "pdf").catch((cause: Error) => setError(cause.message));
    if (action === "new-from-template") return navigate(`/proposals/${p.id}/edit?new=template`);
    if (action === "delete") return setOpen("delete");
  };

  // Why a greyed-out item can't be chosen yet, as its tooltip.
  const why = {
    addendum: useCopy("proposal-more.why.addendum", "Needs an approved version that was sent, with changes since it was approved."),
    generateBeo: useCopy("proposal-more.why.generate-beo", "A BEO is generated once the proposal reaches Closing or Closed."),
    noVersion: useCopy("proposal-more.why.no-version", "There's no version yet. Edit the document or upload one first."),
    pending: useCopy("proposal-more.why.pending", "Waiting for an approver."),
    approved: useCopy("proposal-more.why.approved", "This version is already approved."),
  };
  const refusal = proposalUploadRefusal(p.stage);
  const options: { value: MoreAction; label: React.ReactNode; disabled?: boolean; hint?: string; shown: boolean }[] = [
    { value: "addendum", shown: canWrite, disabled: !mayAddendum, hint: why.addendum, label: <T id="event-proposals.proposal-drawer.record-addendum-sent">Record addendum sent</T> },
    { value: "generate-beo", shown: can("events.write"), disabled: !mayGenerateBeoFrom(p.stage), hint: why.generateBeo, label: <T id="beo.generate-from-proposal.button">Generate BEO</T> },
    approver
      ? { value: "approval", shown: true, label: <T id="proposal-more.approve">Approve</T> }
      : { value: "approval", shown: canWrite, disabled: !current || pending || p.approval?.status === "approved",
        hint: !current ? why.noVersion : pending ? why.pending : why.approved,
        label: pending ? <T id="proposal-more.awaiting-approval">Awaiting approval</T> : <T id="proposal-more.request-approval">Request approval</T> },
    { value: "upload", shown: canWrite, disabled: !mayUpload, hint: refusal, label: <T id="proposal-page.toolbar.upload-new-version">Upload new version</T> },
    { value: "download", shown: true, disabled: !current, hint: why.noVersion, label: <T id="proposal-page.toolbar.download">Download</T> },
    { value: "new-from-template", shown: canWrite, disabled: !mayUpload, hint: refusal, label: <T id="proposal-page.toolbar.new-from-template">New from template</T> },
    { value: "delete", shown: p.canDelete, label: <T id="proposals.delete.button">Delete</T> },
  ];
  return (
    <span className="proposal-more">
      <Dropdown aria-label="More" value="" summary={<T id="proposal-more.more">More</T>}
        options={options.filter((option) => option.shown)
          .map(({ value, label, disabled, hint }) => ({ value, label, disabled, hint: disabled ? hint : undefined }))}
        onValueChange={(value) => act(value as MoreAction)} />
      <input ref={fileInput} type="file" multiple hidden aria-label="Upload version (.docx or PDF)"
        accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void run(() => uploadProposalVersion(p.id, files));
        }} />
      {open === "addendum" && current && (
        <AddendumForm eventId={p.eventId} versionId={current.id} changes={addendumChanges}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} />
      )}
      {open === "review" && current && (
        <Dialog open size="lg" onClose={() => setOpen(null)} title={<T id="proposal-more.review.title">Review the proposal for approval</T>}
          description={<T id="proposal-more.review.description">Check the values read from the current version, then submit it for approval.</T>}>
          <ProposalReview key={current.id} id={p.id} version={current}
            canWrite={canWrite && Boolean(p.currentVersion) && p.approval?.status !== "approved"}
            guestCount={null}
            onSubmitted={() => { setOpen(null); onChanged(); }} />
        </Dialog>
      )}
      {open === "delete" && <DeleteProposalDialog proposal={p} onClose={() => setOpen(null)} onDeleted={onDeleted} />}
    </span>
  );
}

// Record addendum sent: the changes it covers and when it went out.
function AddendumForm({ eventId, versionId, changes, onClose, onSaved }: {
  eventId: string;
  versionId: string;
  changes: ProposalDetail["changeLog"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open size="md" onClose={onClose} title={<T id="event-proposals.proposal-drawer.record-addendum-sent">Record addendum sent</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onClose}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button type="submit" form="proposal-addendum-form" disabled={busy || !chosen.length}><T id="event-proposals.proposal-drawer.save-addendum">Save addendum</T></Button>
      </>}>
      <form id="proposal-addendum-form" className="proposal-status-form" onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
          await proposalsApi.recordAddendum(eventId, { proposalVersionId: versionId, changeIds: chosen, sentAt: new Date(`${date}T12:00:00Z`).toISOString() });
          onSaved();
        } catch (cause) {
          setError((cause as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <FormField label={<T id="event-proposals.proposal-drawer.sent-date">Sent date</T>}><input type="date" required value={date} onChange={(event) => setDate(event.target.value)} /></FormField>
        {changes.map((change) => (
          <label key={change.id}>
            <RoundCheck checked={chosen.includes(change.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, change.id] : chosen.filter((id) => id !== change.id))} />
            {" "}{change.path}: {JSON.stringify(change.oldValue)} → {JSON.stringify(change.newValue)}
          </label>
        ))}
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}
