import { useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { T } from "../../../app/copy";
import type { ExportFormat } from "./file-names";
import "./download-menu.css";

// The Download menu on proposals, their versions and BEOs: Word (.docx)
// and PDF. `note` says when a PDF is made in the browser.
export function DownloadMenu({
  label,
  onDownload,
  note,
  formats = ["docx", "pdf"],
}: {
  // What is downloaded, for screen readers ("Gala proposal v2").
  label: string;
  onDownload: (format: ExportFormat) => Promise<unknown>;
  note?: ReactNode;
  // A PDF-only proposal version offers PDF only.
  formats?: ExportFormat[];
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState("");
  // The choices exist only while the menu is open, so a closed menu takes no room.
  const [open, setOpen] = useState(false);
  const run = async (format: ExportFormat) => {
    setBusy(format);
    setError("");
    try {
      await onDownload(format);
      if (menu.current) menu.current.open = false;
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <details className="download-menu" ref={menu} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="btn btn-outline" aria-label={`Download ${label}`}>
        <Download size={14} aria-hidden /> <T id="documents.download-menu.download">Download</T>
      </summary>
      {open && <div className="download-menu-items" role="group" aria-label={`Formats for ${label}`}>
        {formats.includes("docx") && <button type="button" disabled={busy !== null} onClick={() => void run("docx")}>
          {busy === "docx" ? <T id="documents.download-menu.preparing">Preparing…</T> : <T id="documents.download-menu.word">Word (.docx)</T>}
        </button>}
        <button type="button" disabled={busy !== null} onClick={() => void run("pdf")}>
          {busy === "pdf" ? <T id="documents.download-menu.preparing">Preparing…</T> : <T id="documents.download-menu.pdf">PDF</T>}
        </button>
        {note && <small className="muted">{note}</small>}
        {error && <p role="alert" className="error-message">{error}</p>}
      </div>}
    </details>
  );
}
