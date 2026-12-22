import { useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { mayGenerateBeoFrom } from "../../../shared/beo-from-proposal";
import { proposalUploadRefusal, uploadableProposalStages, type ProposalDetail, type ProposalStage } from "../../../shared/proposals";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Dialog } from "../../components/shared/dialog";
import type { MoreItem } from "../../components/shared/record-header";
import { ApiRequestError } from "../../services/core";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { downloadProposal } from "../documents/export/proposal-export";
import { DeleteProposalDialog } from "./delete-proposal";
import { ProposalReview } from "./proposal-review";

// The proposal page's More menu. It holds what the removed Review,
// Stage history and Stage and booking cards did besides the status. With the
// record header rule it lists Print, Download, Generate BEO, Upload new version,
// New from template and Delete, last. An action the proposal can't take yet is
// listed greyed out, with the reason as its tooltip; one the viewer
// may never take is left out.
export const proposalMoreActions = ["print", "download", "generate-beo", "upload", "new-from-template", "delete"] as const;
type MoreAction = (typeof proposalMoreActions)[number];

type ProposalMoreContext = {
  eventTitle: string;
  // The page's Print: it waits for the PDF, busy meanwhile.
  print: { busy: boolean; start: () => void };
  run: (change: () => Promise<ProposalDetail>) => Promise<boolean>;
  onDeleted: () => void;
  setError: (message: string) => void;
};

// Called with the page's other hooks; the function it returns gives the
// loaded proposal's More items and the dialogs they open (`extra`, rendered
// beside More).
export function useProposalMore() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<"review" | "delete" | null>(null);
  // Why a greyed-out item can't be chosen yet, as its tooltip.
  const why = {
    generateBeo: useCopy("proposal-more.why.generate-beo", "A BEO is generated once the proposal reaches Closing or Closed."),
    noVersion: useCopy("proposal-more.why.no-version", "There's no version yet. Edit the document or upload one first."),
  };
  return (p: ProposalDetail, { eventTitle, print, run, onDeleted, setError }: ProposalMoreContext): { items: MoreItem[]; extra: ReactNode } => {
    const canWrite = can("proposals.write");
    const current = p.versions.find((version) => version.current);
    const mayUpload = (uploadableProposalStages as readonly ProposalStage[]).includes(p.stage);

    const generateBeo = async () => {
      setError("");
      try {
        const beo = await proposalsApi.generateBeo(p.id);
        navigate(`/events/${p.eventId}/beo/${beo.id}`);
      } catch (cause) {
        // An unreviewed version goes to its review first.
        if (cause instanceof ApiRequestError && cause.code === "MAPPING_REQUIRED") return setOpen("review");
        setError((cause as Error).message);
      }
    };
    const act = (action: MoreAction) => {
      if (action === "print") return print.start();
      if (action === "generate-beo") return void generateBeo();
      if (action === "upload") {
        if (!mayUpload) return setError(proposalUploadRefusal(p.stage));
        return fileInput.current?.click();
      }
      if (action === "download" && current)
        return void downloadProposal({ eventTitle, version: current.number, docx: current.docx, pdf: current.pdf }, "pdf").catch((cause: Error) => setError(cause.message));
      if (action === "new-from-template") return navigate(`/proposals/${p.id}/edit?new=template`);
      if (action === "delete") return setOpen("delete");
    };

    const refusal = proposalUploadRefusal(p.stage);
    const options: (Omit<MoreItem, "onSelect" | "id"> & { id: MoreAction; shown: boolean })[] = [
      { id: "print", text: "Print", shown: true, disabled: !current || print.busy, hint: current ? undefined : why.noVersion, label: <T id="proposal-page.header.print">Print</T> },
      { id: "download", text: "Download", shown: true, disabled: !current, hint: why.noVersion, label: <T id="proposal-page.toolbar.download">Download</T> },
      { id: "generate-beo", text: "Generate BEO", shown: can("events.write"), disabled: !mayGenerateBeoFrom(p.stage), hint: why.generateBeo, label: <T id="beo.generate-from-proposal.button">Generate BEO</T> },
      { id: "upload", text: "Upload new version", shown: canWrite, disabled: !mayUpload, hint: refusal, label: <T id="proposal-page.toolbar.upload-new-version">Upload new version</T> },
      { id: "new-from-template", text: "New from template", shown: canWrite, disabled: !mayUpload, hint: refusal, label: <T id="proposal-page.toolbar.new-from-template">New from template</T> },
      { id: "delete", text: "Delete", kind: "destructive", shown: p.canDelete, label: <T id="proposals.delete.button">Delete</T> },
    ];
    const items = options.filter((option) => option.shown).map((option): MoreItem => ({
      id: option.id, label: option.label, text: option.text, kind: option.kind, disabled: option.disabled, hint: option.hint, onSelect: () => act(option.id),
    }));
    const extra = <>
      <input ref={fileInput} type="file" multiple hidden aria-label="Upload version (.docx or PDF)"
        accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void run(() => uploadProposalVersion(p.id, files));
        }} />
      {open === "review" && current && (
        <Dialog open size="lg" onClose={() => setOpen(null)} title={<T id="proposal-more.review.heading">Review the current version</T>}
          description={<T id="proposal-more.review.hint">Check the values read from the file. The BEO is made from them.</T>}>
          <ProposalReview key={current.id} id={p.id} version={current} canWrite={canWrite} guestCount={null}
            onSaved={() => { setOpen(null); void generateBeo(); }} />
        </Dialog>
      )}
      {open === "delete" && <DeleteProposalDialog proposal={p} onClose={() => setOpen(null)} onDeleted={onDeleted} />}
    </>;
    return { items, extra };
  };
}
