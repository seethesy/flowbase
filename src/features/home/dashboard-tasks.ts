import { blockVisible } from "../../../shared/block-visibility";
import type { DashboardLayout } from "../../../shared/dashboard-layout";
import type { HomeDashboard } from "../../../shared/home-dashboard";
import type { LayoutDoc } from "../../../shared/layout";
import { blockShown } from "../../../shared/page-grid";

// Whether My Tasks is on this person's Dashboard: not hidden in their own
// layout, nor by the Admin (for everyone, for their role, or on a phone).
export function showsMyTasks({ admin, own, role, phone }: { admin: LayoutDoc | null; own: DashboardLayout | null; role: string | undefined; phone: boolean }): boolean {
  const block = admin?.blocks.find((each) => each.id === "my-tasks");
  if (block && (!blockShown(block) || !blockVisible("dashboard.home", block, role) || (phone && block.hidePhone))) return false;
  return !own?.hidden.includes("my-tasks");
}

// What All Tasks lists: every task but those My Tasks lists beside it, of the
// roles picked in its filter (none: every role).
export function allTasksRows(data: Pick<HomeDashboard, "allTasks" | "myTasks">, roles: readonly string[], mineShown: boolean) {
  const mine = new Set(mineShown ? data.myTasks.map((task) => task.id) : []);
  return (data.allTasks ?? []).filter((row) => !mine.has(row.task.id) && (!roles.length || row.assigneeRoles.some((role) => roles.includes(role))));
}
