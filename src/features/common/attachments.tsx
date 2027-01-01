import { Allowed } from "../../app/permissions";
import { attachmentWriteActions } from "../../../shared/policy";
import { useRef } from "react";
import { FileText, Upload, Trash2 } from "lucide-react";
import type { AttachmentRecordType } from "../../../shared/attachments";
import { LinesPlaceholder, Button, Section, ErrorText } from "../../components/shared";
import "./attachments.css";
import { ATTACHMENT_ACCEPT, useAttachments } from "./use-attachments";
import { T } from "../../app/copy";
import { copySlug } from "../../../shared/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";

// Photos and documents attached to a record, in a card (useAttachments has the
// list and what can be done with it).
export function Attachments({
  recordType,
  recordId,
  group = "",
  title = "Files",
}: {
  recordType: AttachmentRecordType;
  recordId: string;
  group?: string;
  title?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { files, shown, busy, error, upload, open, archive } = useAttachments(recordType, recordId, group);
  const pick = async (picked: FileList | null) => {
    await upload(picked);
    if (input.current) input.current.value = "";
  };
  return (
    <Section
      title={<T id={`attachments.title.${copySlug(title)}`}>{title}</T>}
      action={
        <LayoutItem id="attachments.upload" name="Upload"><Allowed action={attachmentWriteActions[recordType]}>
          <input
            ref={input}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            multiple
            hidden
            aria-label={`Add to ${title}`}
            onChange={(e) => void pick(e.target.files)}
          />
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Upload size={14} />
            {busy ? <T id="attachments.attachments.uploading">Uploading…</T> : <T id="attachments.attachments.add-files">Add Files</T>}
          </Button>
        </Allowed></LayoutItem>
      }
    >
      <ErrorText message={error} />
      {files.error ? (
        <ErrorText message={files.error} />
      ) : shown.length ? (
        <LayoutItem id="attachments.files" name="File List"><ul className="attachment-grid">
          {shown.map((file) => (
            <li key={file.id}>
              {file.kind === "photo" ? (
                <a
                  href={file.urls.display}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => void open(e, file, "display")}
                >
                  <img src={file.urls.thumb} alt={file.caption || file.fileName} />
                </a>
              ) : (
                <a
                  href={file.urls.original}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => void open(e, file, "original")}
                >
                  <FileText size={28} />
                  <span>{file.fileName}</span>
                </a>
              )}
              <small>{file.caption || file.fileName}</small>
              <Allowed action={attachmentWriteActions[recordType]}>
                <Button
                  variant="destructive-ghost"
                  size="icon"
                  aria-label={`Remove ${file.fileName}`}
                  onClick={() => void archive(file)}
                >
                  <Trash2 size={14} />
                </Button>
              </Allowed>
            </li>
          ))}
        </ul></LayoutItem>
      ) : (
        // The card's hint, one part whether loading (grey lines) or empty.
        <LayoutItem id="attachments.hint" name="Files Hint">
          {files.loading ? <LinesPlaceholder /> : <p className="muted"><T id="attachments.attachments.no-files-yet">No files yet.</T></p>}
        </LayoutItem>
      )}
    </Section>
  );
}
