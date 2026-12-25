// @vitest-environment node
import { eventPage, operationsPage } from "../../shared/page-layout-defaults";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildManifest,
  lostKeys,
  manifestText,
  MANIFEST_PATH,
  renameListProblems,
  scanSource,
  type LiveEditManifest,
} from "../../scripts/live-edit-keys.mjs";
import { liveEditRenames, renameCopyOverrides, type LiveEditRenames } from "../../shared/live-edit-renames";

// The Admin's saved wording and layouts are matched to the code by
// key. The committed manifest lists every key; a key or block id that
// disappears needs a rename or a removed entry in shared/live-edit-renames.ts.

const { manifest, problems } = buildManifest(".");
// As text: a wording list that is not valid JSON fails the check that names the command.
const committed = readFileSync(MANIFEST_PATH, "utf8").replace(/\r\n/g, "\n");

// The base branch's manifest: the PR's base in CI (fetch-depth 0), else main.
function baseManifest(): LiveEditManifest | null {
  const branch = process.env.GITHUB_BASE_REF || "main";
  for (const ref of [`origin/${branch}`, branch]) {
    try {
      const mergeBase = execFileSync("git", ["merge-base", "HEAD", ref], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      return JSON.parse(
        execFileSync("git", ["show", `${mergeBase}:${MANIFEST_PATH}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
      ) as LiveEditManifest;
    } catch {
      // No such ref, or the base has no manifest yet (the branch that adds it).
    }
  }
  return null;
}

describe("live-edit key manifest", () => {
  it("can place every block on its page", () => {
    expect(problems).toEqual([]);
  });

  it("is up to date: run npm run live-edit:keys and commit shared/generated/live-edit-keys.json", () => {
    expect(committed).toBe(manifestText(manifest));
  });

  it("lists wording, placeholders, blocks, field cards and tables", () => {
    expect(manifest.copy["nav.beos"]).toEqual([]);
    expect(Object.keys(manifest.copy).length).toBeGreaterThan(1000);
    expect(manifest.layout["clients.detail"].fieldCards).toEqual(["client-facts"]);
    expect(manifest.layout["dashboard.home"].blocks).toContain("my-leads");
    expect(manifest.tables).toContain("leads.inbox.table");
    // Sidebar heading and tab keys, with each heading's Overview tab.
    expect(manifest.nav).toContain("sales");
    expect(manifest.nav).toContain("sales.network");
    expect(manifest.nav).toContain("sales.time-tracking");
    expect(manifest.nav).toContain("events.overview");
    // The event page's blocks come from blockIds, which must name every card its default places.
    expect(manifest.layout["events.detail"].blocks).toEqual(Object.keys(eventPage.heights).sort());
    expect(manifest.layout["events.operations"].blocks).toEqual(Object.keys(operationsPage.heights).sort());
    expect(manifest.layout["leads.detail"].blocks).toEqual([
      "at-a-glance", "communication-log", "details", "duplicates", "emails", "history", "notes", "payload", "proposal",
    ]);
  });

  it("keeps every key and block id the base branch had, or lists it in shared/live-edit-renames.ts", () => {
    const base = baseManifest();
    if (!base) return;
    expect(lostKeys(base, manifest, liveEditRenames)).toEqual([]);
  });

  it("names only renames and removals of keys that exist", () => {
    // A rename's target must be a key the code renders now.
    const known = (key: string) =>
      Object.hasOwn(manifest.copy, key) || manifest.copyPrefixes.some((prefix) => key.startsWith(prefix));
    expect(Object.values(liveEditRenames.copy).filter((key) => !known(key))).toEqual([]);
    for (const [entry, id] of Object.entries(liveEditRenames.blocks)) {
      const pageKey = entry.slice(0, entry.indexOf("/"));
      const page = manifest.layout[pageKey];
      expect([...(page?.blocks ?? []), ...(page?.fieldCards ?? [])], entry).toContain(id);
    }
  });

  it("keeps the rename list sorted, each name once, with no name a screen still shows", () => {
    expect(renameListProblems(readFileSync("shared/live-edit-renames.ts", "utf8"), manifest)).toEqual([]);
  });

  it("carries wording saved under every renamed key over to its new key", () => {
    for (const [from, to] of Object.entries(liveEditRenames.copy)) expect(renameCopyOverrides({ [from]: "Saved" }), from).toEqual({ [to]: "Saved" });
  });

  it("keeps an invoice page's wording apart from the Invoices table's headings", () => {
    const saved = Object.fromEntries(["client", "event", "paid-on", "sent-on", "total"].flatMap((name) =>
      [[`invoices.${name}`, `Page ${name}`], [`invoices.table.column.${name}`, `Table ${name}`]]));
    expect(renameCopyOverrides(saved)).toEqual(saved);
    expect(renameCopyOverrides({ "invoices.client": "Billed to" })).toEqual({ "invoices.client": "Billed to" });
  });
});

describe("the rename list's check", () => {
  const shown: LiveEditManifest = {
    version: 1,
    copy: { "a.shown": [], "a.new": [] },
    copyPrefixes: ["a."],
    layout: { "a.page": { blocks: ["shown", "new"], fieldCards: ["facts"] } },
    tables: [],
  };
  const list = ({ copy = "", blocks = "", goneCopy = "", goneBlocks = "" }) =>
    `export const liveEditRenames: LiveEditRenames = { copy: { ${copy} }, blocks: { ${blocks} }, removed: { copy: [${goneCopy}], blocks: [${goneBlocks}] } };`;
  const check = (parts: Parameters<typeof list>[0]) => renameListProblems(list(parts), shown);

  it("passes a sorted list of names no screen shows, also under a prefix built at run time", () => {
    expect(check({ copy: `"a.b": "a.new", "a.c": "a.new"`, blocks: `"a.page/b": "new"`, goneCopy: `"a.d", "a.e"`, goneBlocks: `"a.page/c", "a.page/d"` })).toEqual([]);
  });

  it("names an entry out of order", () => {
    expect(check({ copy: `"a.c": "a.new", "a.b": "a.new"` })).toEqual(['copy is not sorted: "a.b" comes after "a.c".']);
    expect(check({ blocks: `"a.page/c": "new", "a.page/b": "new"` })).toEqual(['blocks is not sorted: "a.page/b" comes after "a.page/c".']);
    expect(check({ goneCopy: `"a.e", "a.d"` })).toEqual(['removed.copy is not sorted: "a.d" comes after "a.e".']);
    expect(check({ goneBlocks: `"a.page/d", "a.page/c"` })).toEqual(['removed.blocks is not sorted: "a.page/c" comes after "a.page/d".']);
  });

  it("names an entry listed twice", () => {
    expect(check({ copy: `"a.b": "a.new", "a.b": "a.new"` })).toEqual(['copy lists "a.b" twice.']);
    expect(check({ goneCopy: `"a.d", "a.d"` })).toEqual(['removed.copy lists "a.d" twice.']);
  });

  it("names an entry a screen still shows", () => {
    expect(check({ copy: `"a.shown": "a.new"` })).toEqual(['copy lists "a.shown" as renamed, but a screen still shows it.']);
    expect(check({ blocks: `"a.page/shown": "new"` })).toEqual(['blocks lists "a.page/shown" as renamed, but a screen still shows it.']);
    expect(check({ goneCopy: `"a.shown"` })).toEqual(['removed.copy lists "a.shown" as gone, but a screen still shows it.']);
    expect(check({ goneBlocks: `"a.page/facts"` })).toEqual(['removed.blocks lists "a.page/facts" as gone, but a screen still shows it.']);
  });

  it("names a rename to a name that is gone", () => {
    expect(check({ copy: `"a.b": "a.d"`, goneCopy: `"a.d"` })).toEqual(['copy renames "a.b" to "a.d", which removed.copy lists as gone.']);
    expect(check({ blocks: `"a.page/b": "c"`, goneBlocks: `"a.page/c"` })).toEqual(['blocks renames "a.page/b" to "c", which removed.blocks lists as gone.']);
  });
});

describe("the CI guard", () => {
  const base: LiveEditManifest = {
    version: 1,
    copy: { "staff.staff-form.save-profile": [], "tasks.list.title": [], "events.event-detail.notes": [] },
    copyPrefixes: ["events.event-detail."],
    layout: { "events.detail": { blocks: ["notes", "files"], fieldCards: ["event-facts"] } },
    tables: [],
  };
  const head: LiveEditManifest = {
    ...base,
    copy: { "staff.staff-form.save": [], "tasks.list.title": [] },
    layout: { "events.detail": { blocks: ["event-notes"], fieldCards: ["event-facts"] } },
  };
  const none: LiveEditRenames = { copy: {}, blocks: {}, removed: { copy: [], blocks: [] } };

  it("fails on a renamed or dropped key and says which file to update", () => {
    const lost = lostKeys(base, head, none);
    expect(lost).toHaveLength(4);
    expect(lost[0]).toContain('"staff.staff-form.save-profile" is gone');
    expect(lost[0]).toContain("shared/live-edit-renames.ts");
    // A literal key under a run-time prefix still counts as lost.
    expect(lost[1]).toContain("events.event-detail.notes");
    expect(lost[2]).toContain('"events.detail/notes"');
    expect(lost[3]).toContain('"events.detail/files"');
  });

  it("passes with a rename or removed entry for each", () => {
    expect(
      lostKeys(base, head, {
        copy: { "staff.staff-form.save-profile": "staff.staff-form.save" },
        blocks: { "events.detail/notes": "event-notes" },
        removed: { copy: ["events.event-detail.notes"], blocks: ["events.detail/files"] },
      }),
    ).toEqual([]);
  });

  it("fails on a rename to a key no screen renders", () => {
    expect(
      lostKeys(base, head, {
        ...none,
        copy: { "staff.staff-form.save-profile": "staff.staff-form.typo" },
        removed: { copy: ["events.event-detail.notes"], blocks: ["events.detail/notes", "events.detail/files"] },
      }),
    ).toEqual(['Wording key "staff.staff-form.save-profile" is renamed to "staff.staff-form.typo", which no screen renders.']);
  });
});

describe("the scanner", () => {
  it("reads blocks, placeholders, prefixes and nav ids", () => {
    const result = scanSource(
      "src/features/example.tsx",
      `export const X = () => (
        <PageGrid pageKey="example.page">
          <Block id="summary" name="Summary"><T id="example.page.hello" values={{ name }}>{"Hello {name}"}</T></Block>
          <LabelT id="labels.example" value={v}>{label}</LabelT>
          <DataTable copyKey="example.table" />
        </PageGrid>
      );`,
    );
    expect(result.blocks.map((block) => `${block.pageKey}/${block.id}`)).toEqual(["example.page/summary"]);
    // Placeholder defaults are string literals, as in the app's own <T>s.
    expect(result.copy.map((usage) => usage.key)).toEqual(["example.page.hello"]);
    expect(result.prefixes).toEqual(["labels.example.", "example.table."]);
    expect(result.problems).toEqual([]);
    const nav = scanSource("src/app/navigation.ts", `const tabs = [{ copyId: "legacy", name: "Legacy", to: "/legacy" }];`);
    expect(nav.copy).toEqual([expect.objectContaining({ key: "nav.legacy", text: "Legacy" })]);
  });

  it("refuses a block it can't name", () => {
    const result = scanSource("src/features/x.tsx", `const X = () => <PageGrid pageKey="x.y">{ids.map((id) => <Block id={id} name="X" />)}</PageGrid>;`);
    expect(result.problems[0]).toContain("literal id");
  });
});
