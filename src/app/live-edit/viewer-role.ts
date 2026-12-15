import { roleKeyOf } from "../../../shared/access";
import { useLiveEdit } from "../copy";
import { usePermissions } from "../permissions";

// The role a page is shown as: the viewer's own, or the role an Admin
// previews. Headings and row items limited to some roles
// hide from the others.
export function useViewerRole(): string | undefined {
  const { actor } = usePermissions();
  const preview = useLiveEdit().previewRole;
  return preview ?? (actor ? roleKeyOf(actor) : undefined);
}
export const shownTo = (visibleTo: readonly string[] | undefined, role: string | undefined) =>
  !visibleTo || !role || visibleTo.includes(role);
