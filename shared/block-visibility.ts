import type { LayoutBlock } from "./layout";
import { cardShown, dashboardCards, DASHBOARD_PAGE_KEY, levelOf, policyMatrix, sourceArea } from "./role-permissions";

// Whether a block shows to this role: the card's visibleTo roles, and
// the role must be able to read the card's source area. Edit mode shows every
// block so an Admin can always reach them.
export function blockVisible(pageKey: string, block: LayoutBlock, role: string | undefined): boolean {
  // Previewing as a role applies the same rules for that role.
  if (!role || block.kind === "text") return true;
  if (!cardShown(block.visibleTo, role)) return false;
  const matrix = policyMatrix();
  if (pageKey === DASHBOARD_PAGE_KEY && block.kind === "builtin") {
    const card = dashboardCards.find((c) => c.key === block.id);
    return !card || levelOf(matrix, role, card.area) !== "none";
  }
  // A Card or Note organizer reads no list.
  if (block.kind === "card" && !block.card.organizer && block.card.source.type === "list") {
    const area = sourceArea[block.card.source.list];
    return !area || levelOf(matrix, role, area) !== "none";
  }
  return true;
}
