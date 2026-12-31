import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import type { AttachmentRecordType } from "../../../shared/attachments";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useCardIds } from "../../components/shared/phone-cards";
import { attachmentsApi } from "../../services/attachments";

// A record's first photo on its phone card, small, or the icon of its kind while
// it has none. The cards on screen ask for their photos in one request. The name
// beside it says what it is, so a screen reader hears nothing here.
export function RecordPhoto({ recordType, id, icon: Icon }: { recordType: AttachmentRecordType; id: string; icon: LucideIcon }) {
  const { can } = usePermissions();
  const ids = useCardIds();
  const covers = useResource(["attachments", "covers", recordType, ids], () => attachmentsApi.covers(recordType, ids), {
    enabled: ids.length > 0 && can("attachments.read"),
    keepPrevious: true,
    expiresAt: (data) => data.urlsExpireAt,
  });
  const url = covers.data?.urls[id];
  // The link that couldn't be shown; a renewed one is tried again.
  const [failed, setFailed] = useState<string>();
  return url && url !== failed
    ? <img className="record-photo" src={url} alt="" loading="lazy" draggable={false} onError={() => setFailed(url)} />
    : <span className="record-photo" aria-hidden="true"><Icon size={18} /></span>;
}
