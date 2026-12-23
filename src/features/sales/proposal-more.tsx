import { useRef, useState, type ReactNode } from "react";
import { lostLeadRefusal, takesNewVersions, type ProposalDetail } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import type { MoreItem } from "../../components/shared/record-header";
import { uploadProposalVersion } from "../../services/proposals";
import { DeleteProposalDialog } from "./delete-proposal";
import { ProposalHistoryDialog } from "./proposal-history";

// The proposal page's More menu: Upload new version, greyed out with the reason
// while the lead is Lost, History, and Delete. One the viewer may never use is left out.
type ProposalMoreContext = {
  run: (change: () => Promise<ProposalDetail>) => Promise<boolean>;
  onDeleted: () => void;
};

// Called with the page's other hooks; the function it returns gives the loaded
// proposal's More items, `extra` (the file picker and the dialogs, rendered
// beside More) and `upload`, which opens the file picker for another button too.
export function useProposalMore() {
  const { can } = usePermissions();
  const fileInput = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  return (p: ProposalDetail, { run, onDeleted }: ProposalMoreContext): { items: MoreItem[]; extra: ReactNode; upload: () => void } => {
    const upload = () => fileInput.current?.click();
    const items: MoreItem[] = [];
    if (can("proposals.write"))
      items.push({ id: "upload", text: "Upload new version", disabled: !takesNewVersions(p.leadStatus), hint: lostLeadRefusal,
        label: <T id="proposal-page.toolbar.upload-new-version">Upload new version</T>, onSelect: upload });
    items.push({ id: "history", text: "History", label: <T id="proposal-history.open">History</T>, onSelect: () => setHistoryOpen(true) });
    if (p.canDelete)
      items.push({ id: "delete", text: "Delete", kind: "destructive", label: <T id="proposals.delete.button">Delete</T>, onSelect: () => setDeleting(true) });
    const extra = <>
      <input ref={fileInput} type="file" multiple hidden aria-label="Upload version (.docx or PDF)"
        accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void run(() => uploadProposalVersion(p.id, files));
        }} />
      {historyOpen && <ProposalHistoryDialog proposal={p} onClose={() => setHistoryOpen(false)} />}
      {deleting && <DeleteProposalDialog proposal={p} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </>;
    return { items, extra, upload };
  };
}
