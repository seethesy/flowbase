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

// New task's two tabs are named like titles: Add One, Add Many.
const tabNames = new Set(["task-lists.new-task-drawer.add-one", "task-lists.new-task-drawer.add-many"]);

it("no action label has a capitalised second word", () => {
  const verbs = /^(New|Add|Upload|Open|Save|Create|Edit|Delete|Remove|Export|Import|Send|Mark|Already) [A-Z][a-z]/;
  expect(all.filter((entry) => verbs.test(entry.text) && !tabNames.has(entry.id)).map((entry) => `${entry.file}: ${entry.id} "${entry.text}"`)).toEqual([]);
});

it("no label starts with a typed \"+ \"", () => {
  expect(all.filter((entry) => entry.text.startsWith("+")).map((entry) => `${entry.file}: ${entry.id} "${entry.text}"`)).toEqual([]);
});
