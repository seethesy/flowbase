import type { ProposalVersion } from "../../../shared/proposals";
import { T } from "../../app/copy";
import { DownloadMenu } from "../documents/export/download-menu";
import { downloadProposal } from "../documents/export/proposal-export";

// Download a proposal version as Word (the stored .docx) or PDF (the
// stored PDF, else made in the browser from the .docx).
export function ProposalDownloadMenu({ eventTitle, title, version }: { eventTitle: string; title: string; version: ProposalVersion }) {
  return (
    <DownloadMenu
      label={`${title} v${version.number}`}
      formats={version.docx ? ["docx", "pdf"] : ["pdf"]}
      onDownload={(format) => downloadProposal({ eventTitle, version: version.number, docx: version.docx, pdf: version.pdf }, format)}
      note={version.pdf ? undefined : (
        <T id="proposals.download.browser-pdf-note">The PDF is made in your browser and can differ slightly from Word for complex layouts.</T>
      )}
    />
  );
}
