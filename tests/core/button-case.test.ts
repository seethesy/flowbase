// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// built-in button wording is sentence case and never starts with a
// typed "+" (the shared plus icon goes before the words instead).
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".tsx") ? [path] : [];
  });
}
const defaults = (text: string) =>
  [...text.matchAll(/<T id="([^"]+)">([^<{]+)<\/T>|useCopy\("([^"]+)",\s*"([^"]+)"\)/g)].map((match) => ({ id: match[1] ?? match[3], text: match[2] ?? match[4] }));
const all = sources("src/features").flatMap((file) => defaults(readFileSync(file, "utf8")).map((entry) => ({ ...entry, file })));

// Named like titles: New task's two tabs, Add One and Add Many, the lead page's
// own buttons and dialog (Create Proposal, a proposal row's trash can), the
// event page's Financials card, the way back to it from Operations and that page's
// Add Task, the Task dialog's Open Task, Company settings › Lists, My
// Templates' New Template and New Email Template, a profile picture's menu, and
// the selection bar's actions.
const titled = new Set(["events.operations.open-event", "events.event-detail.save-changes", "lead-detail.lead-detail.save-changes", "task-lists.event-tasks-section.add-task", "tasks.dialog.open", "task-lists.new-task-drawer.add-one", "task-lists.new-task-drawer.add-many", "lead-detail.proposal.create", "proposals.delete.icon", "create-proposal.title", "create-proposal.save", "event-financials.invoice.create", "event-staffing.add-day", "event-staffing.edit-day", "event-staffing.remove-day", "event-staffing.remove-day.confirm", "event-staffing.shift-form.edit-day", "event-staffing.shift-form.add-day",
  "settings.list-rows.delete-all", "settings.list-rows.delete-all-yes", "settings.list-settings.new-value.placeholder",
  "settings.skills.new-category.placeholder", "settings.skills.add-category",
  "content.bulk.ready", "content.bulk.posted", "staff.staff-directory.add-skill", "staff.staff-directory.remove-skill",
  "my-templates.proposals.new", "my-templates.emails.new", "staff.picture.upload", "staff.picture.remove"]);

it("no action label has a capitalised second word", () => {
  const verbs = /^(New|Add|Upload|Open|Save|Create|Edit|Delete|Remove|Export|Import|Send|Mark|Already) [A-Z][a-z]/;
  expect(all.filter((entry) => verbs.test(entry.text) && !titled.has(entry.id)).map((entry) => `${entry.file}: ${entry.id} "${entry.text}"`)).toEqual([]);
});

it("no label starts with a typed \"+ \"", () => {
  expect(all.filter((entry) => entry.text.startsWith("+")).map((entry) => `${entry.file}: ${entry.id} "${entry.text}"`)).toEqual([]);
});
