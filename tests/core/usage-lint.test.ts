// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import usage from "../../scripts/eslint-usage.mjs";
import { usageControls } from "../../shared/app-usage";

// The static check on recording names: only buttons and links carry one,
// only as a fixed name, and every name written in the app is on the list.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;
const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("flowbase-usage/named-controls", usage.rules["named-controls"], {
  valid: [
    '<Button data-usage="proposal.send" onClick={send}>Send</Button>',
    '<button type="button" data-usage="undo">Undo</button>',
    '<Link to="/x" data-usage={"beo.open"}>Open</Link>',
    '<a href="/x" data-usage="beo.open">Open</a>',
    "<Button type=\"submit\" data-usage={usage}>Save</Button>",
    '<input value={name} data-guide="leads.name" />',
  ],
  invalid: [
    { code: '<input data-usage="lead.save" />', errors: [{ messageId: "element" }] },
    { code: '<textarea data-usage="lead.save" />', errors: [{ messageId: "element" }] },
    { code: '<RichTextEditor data-usage="lead.save" />', errors: [{ messageId: "element" }] },
    { code: '<div data-usage="lead.save">{note.text}</div>', errors: [{ messageId: "element" }] },
    { code: "<Button data-usage={row.name}>Open</Button>", errors: [{ messageId: "value" }] },
    { code: "<Button data-usage={`lead.${action}`}>Go</Button>", errors: [{ messageId: "value" }] },
    { code: "<SearchInput data-usage={query} />", errors: [{ messageId: "element" }, { messageId: "value" }] },
  ],
});

const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(folder, entry.name)) : entry.name.endsWith(".tsx") ? [join(folder, entry.name)] : []);

it("writes only names from the list, and every name on the list somewhere", () => {
  const written = files("src").flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/(?:data-usage=\{?|\busage=)"([^"]*)"/g)].map((match) => match[1]));
  const listed: readonly string[] = usageControls;
  expect(written.filter((name) => !listed.includes(name))).toEqual([]);
  expect(listed.filter((name) => !written.includes(name))).toEqual([]);
});
