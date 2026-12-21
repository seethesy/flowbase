import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import {
  bumpVersion,
  changeEntrySchema,
  changelogSchema,
  compareVersions,
  filterChangelog,
  groupByKind,
  shouldShowUpdateNote,
  stampRelease,
  unreleasedFileSchema,
  type Changelog,
} from "../../shared/changelog";

// The changelog file and its schema, and What's new.
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const entry = { kind: "New", text: "Tables have a Search box.", area: "Settings" };

const log: Changelog = changelogSchema.parse({
  versions: [
    {
      version: "0.2.0",
      date: "2026-12-10",
      entries: [
        { kind: "Fixed", text: "Invoice totals add up again.", area: "Documents", keys: ["FLOW-9"] },
        { kind: "New", text: "Internal events stay off Leads.", area: "Events", link: "/events/overview" },
        { kind: "Improved", text: "The person picker shows who is free.", area: "Staffing" },
      ],
    },
    { version: "0.1.0", date: "2026-12-09", entries: [{ kind: "New", text: "Send invoices by email.", area: "Documents" }] },
  ],
});

describe("changelog schema", () => {
  it("validates the released file", () => {
    const parsed = changelogSchema.safeParse(readJson("shared/changelog.json"));
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data?.versions.at(-1)?.version).toBe("0.1.0");
  });

  it("validates every unreleased entry file", () => {
    // A release empties the folder, and git keeps no empty folder.
    const dir = "changelog/unreleased";
    for (const name of (existsSync(dir) ? readdirSync(dir) : []).filter((file) => file.endsWith(".json"))) {
      const parsed = unreleasedFileSchema.safeParse(readJson(`${dir}/${name}`));
      expect(parsed.error?.issues ?? [], name).toEqual([]);
    }
  });

  it("refuses a kind other than New, Improved or Fixed", () => {
    expect(changeEntrySchema.safeParse(entry).success).toBe(true);
    expect(changeEntrySchema.safeParse({ ...entry, kind: "Feature" }).success).toBe(false);
  });

  it("refuses an empty sentence, a ticket key or code in it, and an unknown area", () => {
    expect(changeEntrySchema.safeParse({ ...entry, text: "  " }).success).toBe(false);
    expect(changeEntrySchema.safeParse({ ...entry, text: "FLOW-12 adds search." }).success).toBe(false);
    expect(changeEntrySchema.safeParse({ ...entry, text: "Uses `DataTable` search." }).success).toBe(false);
    expect(changeEntrySchema.safeParse({ ...entry, area: "Payroll" }).success).toBe(false);
  });

  it("takes an app path as the link and FLOW keys as keys", () => {
    expect(changeEntrySchema.safeParse({ ...entry, link: "/settings", keys: ["FLOW-702"] }).success).toBe(true);
    expect(changeEntrySchema.safeParse({ ...entry, link: "https://example.com" }).success).toBe(false);
    expect(changeEntrySchema.safeParse({ ...entry, keys: ["702"] }).success).toBe(false);
  });

  it("reads a file holding one entry or a list", () => {
    expect(unreleasedFileSchema.parse(entry)).toHaveLength(1);
    expect(unreleasedFileSchema.parse([entry, entry])).toHaveLength(2);
    expect(unreleasedFileSchema.safeParse([]).success).toBe(false);
  });

  it("keeps versions newest first", () => {
    expect(changelogSchema.safeParse({ versions: [...log.versions].reverse() }).success).toBe(false);
  });
});

describe("versions", () => {
  it("compares and bumps them", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(bumpVersion("0.1.0", "minor")).toBe("0.2.0");
    expect(bumpVersion("0.1.3", "patch")).toBe("0.1.4");
    expect(bumpVersion("0.4.2", "major")).toBe("1.0.0");
  });

  it("stamps the unreleased entries under a new version, never an older one or none", () => {
    const stamped = stampRelease(log, [changeEntrySchema.parse(entry)], "0.3.0", "2026-12-11");
    expect(stamped.versions[0]).toMatchObject({ version: "0.3.0", date: "2026-12-11", entries: [{ text: entry.text }] });
    expect(stamped.versions).toHaveLength(3);
    expect(() => stampRelease(log, [], "0.3.0", "2026-12-11")).toThrow(/Nothing to release/);
    expect(() => stampRelease(log, [changeEntrySchema.parse(entry)], "0.2.0", "2026-12-11")).toThrow(/not newer/);
  });
});

describe("What's new", () => {
  it("groups a version's entries New, Improved, Fixed", () => {
    expect(groupByKind(log.versions[0].entries).map((group) => group.kind)).toEqual(["New", "Improved", "Fixed"]);
    expect(groupByKind([changeEntrySchema.parse(entry)]).map((group) => group.kind)).toEqual(["New"]);
  });

  it("searching narrows the entries and drops versions with none left; keys never match", () => {
    const found = filterChangelog(log, { search: "invoice" });
    expect(found.map((release) => release.version)).toEqual(["0.2.0", "0.1.0"]);
    expect(found[0].entries.map((item) => item.text)).toEqual(["Invoice totals add up again."]);
    expect(filterChangelog(log, { search: "picker free" })[0].entries).toHaveLength(1);
    expect(filterChangelog(log, { search: "FLOW-9" })).toEqual([]);
    expect(filterChangelog(log, { area: "Events" }).map((release) => release.version)).toEqual(["0.2.0"]);
    expect(filterChangelog(log, {})).toEqual(log.versions);
  });

  it("the note shows when the version is newer than the one the person saw, once", () => {
    expect(shouldShowUpdateNote("0.1.0", "0.2.0", log)).toBe(true);
    expect(shouldShowUpdateNote("0.2.0", "0.2.0", log)).toBe(false);
    // Never recorded: recorded quietly, no note.
    expect(shouldShowUpdateNote(null, "0.2.0", log)).toBe(false);
    // A rollback to an older version, or a version with no changelog, shows nothing.
    expect(shouldShowUpdateNote("0.2.0", "0.1.0", log)).toBe(false);
    expect(shouldShowUpdateNote("0.2.0", "0.3.0", log)).toBe(false);
  });
});
