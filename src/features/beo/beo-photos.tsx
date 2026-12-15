import type { BeoArea } from "../../../shared/beo";
import { useResource } from "../../app/useResource";
import { attachmentsApi } from "../../services/attachments";

// One BEO area's photos in the given attachment groups: the Setup/Decor
// list's reference photos, the Layout's annotated plan, Photos of space.
export function AreaPhotos({ area, groups, className = "beo-print-image" }: { area: BeoArea; groups: readonly string[]; className?: string }) {
  const files = useResource(["attachments", "beo_area", area.id], () => attachmentsApi.list("beo_area", area.id));
  const photos = (files.data ?? []).filter((file) => file.kind === "photo" && groups.includes(file.group ?? ""));
  return (
    <>
      {photos.map((file) => (
        <img
          key={file.id}
          className={className}
          src={file.urls.display ?? file.urls.thumb}
          alt={file.caption || `${area.name}: ${file.fileName}`}
        />
      ))}
    </>
  );
}
