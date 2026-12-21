import { Allowed } from "../../app/permissions";
import { attachmentWriteActions } from "../../../shared/policy";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { FileText, Upload, Trash2 } from "lucide-react";
import type {
  Attachment,
  AttachmentRecordType,
} from "../../../shared/attachments";
import { attachmentsApi, uploadAttachment } from "../../services/attachments";
import { useResource } from "../../app/useResource";
import { LinesPlaceholder, Button, Section, ErrorText } from "../../components/shared";
import "./attachments.css";
import { useUploadError } from "./upload-error";
import { T } from "../../app/copy";
import { copySlug } from "../../../shared/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";

const ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,application/pdf,.docx";

// Signed links last five minutes. Treat one as expired slightly
// early, so it can't lapse between the click and the download starting.
const EXPIRY_MARGIN_MS = 10_000;
const expired = (file: Attachment) =>
  Boolean(file.urlsExpireAt) &&
  Date.parse(file.urlsExpireAt!) - EXPIRY_MARGIN_MS <= Date.now();

// Photos and documents attached to a record. Signed links expire after
// a few minutes, so the list reloads them on every visit and renews them while
// the record stays open. Every group on a record shares one list
// request, so the groups renew together.
export function Attachments({
  recordType,
  recordId,
  group = "",
  title = "Files",
  empty,
}: {
  recordType: AttachmentRecordType;
  recordId: string;
  group?: string;
  title?: string;
  // The empty line in the card's own words (a recipe's "No photos yet.").
  empty?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const files = useResource(
    ["attachments", recordType, recordId],
    () => attachmentsApi.list(recordType, recordId),
    {
      // The earliest link to expire decides when the list is renewed.
      expiresAt: (list) =>
        list
          .map((file) => file.urlsExpireAt)
          .filter((at): at is string => Boolean(at))
          .sort()[0],
    },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const uploadError = useUploadError();
  const shown = (files.data ?? []).filter((file) => file.group === group);
  const upload = async (picked: FileList | null) => {
    setError("");
    setBusy(true);
    try {
      for (const file of picked ?? [])
        await uploadAttachment(file, { recordType, recordId, group });
      files.reload();
    } catch (e) {
      setError(uploadError(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  // A link that expired while the page stayed open (e.g. the computer slept
  // through the renewal) is never opened: fetch fresh links first. The tab is
  // opened during the click so the browser doesn't block it as a pop-up, then
  // sent to the fresh link, or closed if renewal fails.
  const open = async (
    event: MouseEvent<HTMLAnchorElement>,
    file: Attachment,
    variant: "display" | "original",
  ) => {
    if (!expired(file)) return;
    event.preventDefault();
    setError("");
    const tab = window.open("", "_blank");
    try {
      const fresh = (await files.refresh())?.find(
        (candidate) => candidate.id === file.id,
      );
      const url = fresh && !expired(fresh) ? fresh.urls[variant] : undefined;
      if (!url) throw new Error("This file is no longer available.");
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.open(url, "_blank", "noopener,noreferrer");
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  };
  const archive = async (file: Attachment) => {
    try {
      await attachmentsApi.archive(file.id);
      files.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Section
      title={<T id={`attachments.title.${copySlug(title)}`}>{title}</T>}
      action={
        <LayoutItem id="attachments.upload" name="Upload"><Allowed action={attachmentWriteActions[recordType]}>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            aria-label={`Add to ${title}`}
            onChange={(e) => void upload(e.target.files)}
          />
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Upload size={14} />
            {busy ? <T id="attachments.attachments.uploading">Uploading…</T> : <T id="attachments.attachments.add-files">Add files</T>}
          </Button>
        </Allowed></LayoutItem>
      }
    >
      <ErrorText message={error} />
      {files.error ? (
        <ErrorText message={files.error} />
      ) : shown.length ? (
        <LayoutItem id="attachments.files" name="File list"><ul className="attachment-grid">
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
        <LayoutItem id="attachments.hint" name="Files hint">
          {files.loading ? <LinesPlaceholder /> : <p className="muted">{empty ?? <T id="attachments.attachments.no-files-yet">No files yet.</T>}</p>}
        </LayoutItem>
      )}
    </Section>
  );
}
