import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findDeleteButtons } from "./delete-buttons";

// Every Delete button in the app is red. This guard reads every
// component and fails on a button that says "delete" or shows a trash icon
// without the red style, so new ones stay red.
//
// change: the guard checks each button's DEFAULT style only (what the
// code draws). In live edit an Admin may recolor a button, Delete buttons
// included (`rows[row].items[id].style.buttonFill`, `.layout-button-fill` in
// globals.css); a recolored Delete button isn't an offender. The default stays
// red #a91e34.

// Trash buttons that only take something off a view: not red.
const notDeleting: { file: string; label: RegExp; reason: string }[] = [
  { file: "src/app/live-edit/card-builder.tsx", label: /Remove filter/, reason: "takes a filter off a card's view" },
  { file: "src/app/live-edit/table-filters-editor.tsx", label: /Remove \$\{name\} filter/, reason: "takes a filter off a table's filter bar" },
];

const allowed = (file: string, label: string) => notDeleting.some((entry) => entry.file === file.replaceAll("\\", "/") && entry.label.test(label));

describe("red Delete buttons", () => {
  it("makes every delete button in the app red", () => {
    const files = globSync("src/**/*.tsx");
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.flatMap((file) => findDeleteButtons(file, readFileSync(file, "utf8")))
      .filter((button) => !button.red && !allowed(button.file, button.label))
      .map((button) => `${button.file}:${button.line} ${button.label}`);
    expect(offenders).toEqual([]);
  });

  it("keeps the exceptions to buttons that exist and aren't red", () => {
    for (const entry of notDeleting) {
      const found = findDeleteButtons(entry.file, readFileSync(entry.file, "utf8")).filter((button) => entry.label.test(button.label));
      expect(found.length, entry.file).toBeGreaterThan(0);
      expect(found.every((button) => !button.red), entry.file).toBe(true);
    }
  });

  // A new Delete button without the red style is caught.
  it("fails on a new Delete button that isn't red", () => {
    const fixture = `
      export const Plain = () => <Button variant="outline" onClick={go}><T id="x.delete">Delete</T></Button>;
      export const Icon = () => <Button variant="ghost" size="icon" aria-label="Remove line"><Trash2 size={14} /></Button>;
      export const Native = () => <button type="button" aria-label={\`Delete \${name}\`}>x</button>;
      export const Red = () => <Button variant="destructive">Delete</Button>;
      export const RedIcon = () => <Button variant="destructive-ghost" aria-label="Remove"><Trash2 /></Button>;
      export const RedRow = () => <Button variant="destructive-outline">Delete</Button>;
      export const LiveEdit = () => <button className="layout-delete" aria-label="Remove box"><Trash2 /></button>;
      export const Cancel = () => <Button variant="outline"><T id="tasks.delete-cancel">Cancel</T></Button>;
      export const Save = () => <Button>Save</Button>;
    `;
    const found = findDeleteButtons("fixture.tsx", fixture);
    expect(found.filter((button) => !button.red).map((button) => button.line)).toEqual([2, 3, 4]);
    expect(found.filter((button) => button.red)).toHaveLength(4);
  });

  // The app's red is #a91e34 everywhere; hover and pressed #8a1829.
  it("uses #a91e34 for the app's red and no longer #b91c1c", () => {
    // The colours are tokens (tokens.css), used by name in globals.css.
    const tokens = readFileSync("src/styles/tokens.css", "utf8");
    expect(tokens).toMatch(/--error:\s*#a91e34;/);
    expect(tokens).toMatch(/--danger-hover:\s*#8a1829;/);
    const globals = readFileSync("src/styles/globals.css", "utf8");
    expect(globals).toMatch(/\.btn-danger \{\s*background: var\(--danger-fill\);/);
    expect(tokens).toMatch(/--danger-fill:\s*#a91e34;/);
    expect(globals).toMatch(/\.btn-danger:active:not\(:disabled\) \{\s*background: var\(--danger-hover\);/);
    expect(globals).toMatch(/\.error-message \{[^}]*color: var\(--error\);/);
    expect(globals).toMatch(/button\.layout-delete \{ color: var\(--error\); \}/);
    const old = globSync("src/**/*.{ts,tsx,css}").filter((file) => /#b91c1c|#991b1b/i.test(readFileSync(file, "utf8")));
    expect(old).toEqual([]);
  });
});

describe("recolored Delete buttons", () => {
  it("lets an Admin's button colors win over the default red, but never on edit chrome", () => {
    const css = readFileSync("src/styles/globals.css", "utf8");
    // Real buttons (.btn) and a styled row item's own <button>.
    expect(css).toContain(":is(.layout-button-fill .btn, .layout-row-item.layout-button-fill button):not(.layout-mini-button, .layout-delete) { background: var(--button-fill); }");
  });
});
