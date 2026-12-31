import { useState, type MouseEvent } from "react";
import type { Attachment, AttachmentRecordType } from "../../../shared/attachments";
import { attachmentsApi, uploadAttachment } from "../../services/attachments";
import { useResource } from "../../app/useResource";
import { linkExpired, openFreshLink } from "./signed-links";
import { useUploadError } from "./upload-error";

export const ATTACHMENT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf,.docx";

// A record's photos and documents: the list, and adding, opening and removing
// one. The Attachments card draws it, and so do a recipe's and a menu item's
// photos. Signed links expire after a few minutes, so the list reloads them on
// every visit and renews them while the record stays open. Every group on a
// record shares one list request, so the groups renew together.
export function useAttachments(recordType: AttachmentRecordType, recordId: string, group = "") {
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
    }
  };
  // A link that expired while the page stayed open (e.g. the computer slept
  // through the renewal) is never opened: fetch fresh links first.
  const open = async (
    event: MouseEvent<HTMLAnchorElement>,
    file: Attachment,
    variant: "display" | "original",
  ) => {
    if (!linkExpired(file)) return;
    event.preventDefault();
    setError("");
    try {
      await openFreshLink(async () => {
        const fresh = (await files.refresh())?.find((candidate) => candidate.id === file.id);
        return fresh && !linkExpired(fresh) ? fresh.urls[variant] : undefined;
      });
    } catch (e) {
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
  return { files, shown, busy, error, upload, open, archive };
}
