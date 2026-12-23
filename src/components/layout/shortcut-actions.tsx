import { lazy, Suspense, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLiveEdit } from "../../app/copy";
import { visibleGroups } from "../../app/navigation";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { affectedBy } from "../../app/queryAreas";
import { useSavedShortcuts } from "../../app/shortcut-setting";
import { pressSave, pressShortcut, saveEditor, topDialog } from "../../app/shortcut-press";
import { useShortcutHandler } from "../../app/shortcuts";
import type { ChangeArea } from "../../../shared/realtime";
import { shortcuts, type ShortcutId } from "../../../shared/shortcuts";

// What each keyboard shortcut does, mounted once by the app shell. Most press
// the button on screen that does it (src/app/shortcut-press.ts); New task and
// New lead open their form over any page, and Go to opens a page the person
// may see.

const ShortcutsDialog = lazy(() => import("../shortcut-table").then((module) => ({ default: module.ShortcutsDialog })));
const NewTaskDrawer = lazy(() => import("../../features/tasks/task-form").then((module) => ({ default: module.NewTaskDrawer })));
const NewLeadForm = lazy(() => import("../../features/leads/lead-entry").then((module) => ({ default: module.NewLeadForm })));

// Over an open dialog or drawer, and while the page editor is open, only these
// work: the rest belong to the page behind.
const OVER_DIALOG: ShortcutId[] = ["save", "search", "quick-actions"];
const WHILE_EDITING: ShortcutId[] = ["save", "show-shortcuts", "quick-actions"];

// Where the bar's arrow keys start (useRovingFocus), on a page and in the editor.
const BAR_BUTTON = "[data-action-bar] [data-bar-button][tabindex='0'], .edit-actions__main [data-bar-button][tabindex='0']";

// What the page behind shows of the new task or lead loads again.
const reload = (area: ChangeArea) => () =>
  void queryClient.invalidateQueries({ predicate: (query) => affectedBy(query.queryKey, [area]) });

export function ShortcutActions() {
  useSavedShortcuts();
  const { editing } = useLiveEdit();
  const { actor, can } = usePermissions();
  const navigate = useNavigate();
  const [open, setOpen] = useState<"shortcuts" | "task" | "lead" | null>(null);
  const close = () => setOpen(null);

  useShortcutHandler((id) => {
    const dialog = topDialog();
    if ((dialog && !OVER_DIALOG.includes(id)) || (editing && !WHILE_EDITING.includes(id))) return;
    const { to } = shortcuts[id];
    if (to) {
      const group = visibleGroups(actor).find((each) => each.tabs.some((tab) => tab.to === to));
      if (group) navigate(to, { state: { navGroup: group.name } });
    } else if (id === "save") {
      if (editing && !dialog) saveEditor();
      else pressSave();
    } else if (id === "show-shortcuts") setOpen("shortcuts");
    else if (id === "quick-actions") {
      pressShortcut(id);
      // Focus goes to the bar once it is drawn, unless a dialog holds it.
      if (!dialog) window.requestAnimationFrame(() => document.querySelector<HTMLElement>(BAR_BUTTON)?.focus());
    } else if (!pressShortcut(id)) {
      if (id === "new-task" && can("tasks.write")) setOpen("task");
      if (id === "new-lead" && can("leads.create")) setOpen("lead");
    }
  });

  if (!open) return null;
  return (
    <Suspense fallback={null}>
      {open === "shortcuts" && <ShortcutsDialog onClose={close} />}
      {open === "task" && <NewTaskDrawer onClose={close} onCreated={reload("tasks")} />}
      {open === "lead" && <NewLeadForm onClose={close} onCreated={reload("leads")} />}
    </Suspense>
  );
}
