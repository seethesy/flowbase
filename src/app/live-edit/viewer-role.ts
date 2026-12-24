import { roleKeyOf, rolesInclude } from "../../../shared/access";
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
  !visibleTo || !role || rolesInclude(visibleTo, role);

// How edit mode marks a card limited to some roles. Hidden from the person
// editing (`seen` false) or from every role: "dimmed", with a "Hidden" badge.
// Hidden from other roles only: "labeled", at full color with a label naming
// them. Everyone sees it: null.
export type RoleMark = { kind: "dimmed" | "labeled"; hiddenFrom: string[] };
export function roleMark(visibleTo: readonly string[] | undefined, roles: readonly string[], seen: boolean): RoleMark | null {
  const hiddenFrom = visibleTo ? roles.filter((role) => !rolesInclude(visibleTo, role)) : [];
  if (!seen || (roles.length > 0 && hiddenFrom.length === roles.length)) return { kind: "dimmed", hiddenFrom };
  return hiddenFrom.length ? { kind: "labeled", hiddenFrom } : null;
}
// One or two roles are named; more are counted ("Hidden from 3 roles").
export const hiddenFromText = (names: readonly string[]) =>
  `Hidden From ${names.length > 2 ? `${names.length} roles` : names.join(" and ")}`;
