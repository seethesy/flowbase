import { z } from "zod";

// The changelog: what changed for staff, version by version. Help ›
// What's new shows the released versions. Released versions live in
// shared/changelog.json, which the app imports; each PR that changes something
// a user can see adds its entries as a new file in changelog/unreleased/, so
// parallel PRs never edit the same lines. A Release
// (scripts/release.mjs) moves those files' entries under the new version.
//
// This file imports nothing but zod, so Node scripts can import it directly.

export const changeKinds = ["New", "Improved", "Fixed"] as const;
export type ChangeKind = (typeof changeKinds)[number];

export const changeAreas = [
  "Leads",
  "Events",
  "Staffing",
  "Inventory",
  "Kitchen",
  "Marketing",
  "Documents",
  "Settings",
  "Help",
  "Other",
] as const;
export type ChangeArea = (typeof changeAreas)[number];

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const versionSchema = z.string().regex(SEMVER, "A version is three numbers, like 1.4.0.");

// One plain-words sentence for staff: no ticket keys and no code.
export const changeEntrySchema = z.strictObject({
  kind: z.enum(changeKinds),
  text: z
    .string()
    .trim()
    .min(1, "Write one plain-words sentence.")
    .max(200, "Keep it to one short sentence (200 characters at most).")
    .refine((text) => !/\bFLOW-\d+/i.test(text), "Keep ticket keys out of the sentence; put them in keys.")
    .refine((text) => !/[`<>{}]/.test(text.replaceAll("{crmName}", "")), "No code in the sentence: write it for staff.")
    // The app is called what Company settings says (shared/crm-name.ts).
    .refine((text) => !/\b(?:Flowbase|Ace CRM)\b/i.test(text), "Write {crmName} for the app's name."),
  area: z.enum(changeAreas),
  // An app path such as /events/overview, shown as a link beside the sentence.
  link: z.string().regex(/^\/[^\s#]*$/, "A link is an app path starting with /.").optional(),
  // The FLOW keys behind the change, for agents. Never shown to staff.
  keys: z.array(z.string().regex(/^FLOW-\d+$/, "A key looks like FLOW-123.")).default([]),
});
export type ChangeEntry = z.infer<typeof changeEntrySchema>;

// A file in changelog/unreleased/: one entry, or a list when a PR delivers
// several visible changes.
export const unreleasedFileSchema = z
  .union([changeEntrySchema, z.array(changeEntrySchema).min(1, "List at least one entry.")])
  .transform((value) => (Array.isArray(value) ? value : [value]));

export const releaseSchema = z.strictObject({
  version: versionSchema,
  date: z.string().regex(DATE, "A date looks like 2026-12-09."),
  entries: z.array(changeEntrySchema).min(1),
});
export type Release = z.infer<typeof releaseSchema>;

// Released versions, newest first, each version once.
export const changelogSchema = z
  .strictObject({ versions: z.array(releaseSchema) })
  .superRefine((log, ctx) => {
    log.versions.forEach((release, index) => {
      const older = log.versions[index + 1];
      if (older && compareVersions(release.version, older.version) <= 0)
        ctx.addIssue({ code: "custom", path: ["versions", index], message: `Versions go newest first: ${release.version} is listed above ${older.version}.` });
    });
  });
export type Changelog = z.infer<typeof changelogSchema>;

const parts = (version: string) => version.split(".").map(Number);

// < 0 when a is older than b, 0 when equal, > 0 when newer.
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return (x[index] ?? 0) - (y[index] ?? 0);
  return 0;
}

export const bumps = ["patch", "minor", "major"] as const;
export type Bump = (typeof bumps)[number];

export function bumpVersion(version: string, bump: Bump): string {
  const [major, minor, patch] = parts(versionSchema.parse(version));
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// The release running now, or the newest one when this version was never
// released (a build from main between releases).
export function currentRelease(log: Changelog, version: string): Release | undefined {
  return log.versions.find((release) => release.version === version) ?? log.versions[0];
}

// New, Improved, Fixed, in that order; kinds with no entries are left out.
export function groupByKind(entries: ChangeEntry[]): { kind: ChangeKind; entries: ChangeEntry[] }[] {
  return changeKinds
    .map((kind) => ({ kind, entries: entries.filter((entry) => entry.kind === kind) }))
    .filter((group) => group.entries.length > 0);
}

// The changelog page's search box and area filter: versions keep only the
// entries that match, and versions with none left drop out. Keys never match.
export function filterChangelog(
  log: Changelog,
  { search = "", area }: { search?: string; area?: ChangeArea | null },
): Release[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return log.versions
    .map((release) => ({
      ...release,
      entries: release.entries.filter((entry) => {
        if (area && entry.area !== area) return false;
        const haystack = `${entry.text} ${entry.area}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((release) => release.entries.length > 0);
}

// The after-update note: shown when this version is newer than the
// one the person last saw. A person never recorded (null) sees nothing: the app
// records the current version for them quietly, so the first note they get is
// for the next release, not for the version they started on.
export function shouldShowUpdateNote(seenVersion: string | null, version: string, log: Changelog): boolean {
  if (!seenVersion || !SEMVER.test(seenVersion)) return false;
  if (!log.versions.some((release) => release.version === version)) return false;
  return compareVersions(version, seenVersion) > 0;
}

// Moves the unreleased entries under a new version (the Release workflow).
export function stampRelease(log: Changelog, entries: ChangeEntry[], version: string, date: string): Changelog {
  if (!entries.length) throw new Error("Nothing to release: changelog/unreleased/ has no entries.");
  if (log.versions[0] && compareVersions(version, log.versions[0].version) <= 0)
    throw new Error(`Version ${version} is not newer than ${log.versions[0].version}.`);
  return changelogSchema.parse({ versions: [{ version, date, entries }, ...log.versions] });
}

// The person's record of the after-update note (GET/POST /api/auth/version-notice).
export const versionNoticeSchema = z.object({ seenVersion: versionSchema.nullable() });
export const versionNoticeDismissSchema = z.object({ version: versionSchema });
