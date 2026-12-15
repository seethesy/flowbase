import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { backupRunSchema } from "../../shared/backup-runs";
import { expectedCounts, reportBody, sendReport } from "../../scripts/backup-run.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const DAY = 24 * 60 * 60 * 1000;
const keyAt = (time: number) =>
  `production/flowbase-${new Date(time).toISOString().slice(0, 19).replace(/:/g, "")}Z.dump`;

function retention(keys: string[], args: string[]) {
  const result = spawnSync(process.execPath, ["scripts/backup-retention.mjs", ...args], {
    cwd: root,
    input: keys.join("\n"),
    encoding: "utf8",
  });
  return { status: result.status, keys: result.stdout.split("\n").filter(Boolean) };
}

describe("backup retention", () => {
  const now = "2026-10-22T07:15:00Z";

  it("selects only dumps older than 30 days", () => {
    const keys = [
      "production/flowbase-2026-09-21T071459Z.dump", // 30 days + 1 s
      "production/flowbase-2026-09-22T071500Z.dump", // exactly 30 days
      "production/flowbase-2026-10-21T071500Z.dump",
      "production/flowbase-2025-01-01T000000Z.dump",
    ];
    expect(retention(keys, ["--now", now])).toEqual({
      status: 0,
      keys: [
        "production/flowbase-2026-09-21T071459Z.dump",
        "production/flowbase-2025-01-01T000000Z.dump",
      ],
    });
  });

  it("never selects objects it did not write", () => {
    const keys = [
      "production/notes.txt",
      "production/flowbase-2020-01-01.dump",
      "production/flowbase-2020-02-31T000000Z.dump",
      "production/other-2020-01-01T000000Z.dump",
      "production/flowbase-2020-01-01T000000Z.dump.bak",
    ];
    expect(retention(keys, ["--now", now]).keys).toEqual([]);
  });

  it("expires encrypted and plain dumps alike", () => {
    const keys = [
      "production/flowbase-2026-09-20T071500Z.dump.age",
      "production/flowbase-2026-09-20T071500Z.dump",
      "production/flowbase-2026-10-21T071500Z.dump.age",
      "production/flowbase-2026-09-20T071500Z.dump.age.bak",
      "production/flowbase-2026-09-20T071500Z.age",
    ];
    expect(retention(keys, ["--now", now]).keys).toEqual([
      "production/flowbase-2026-09-20T071500Z.dump.age",
      "production/flowbase-2026-09-20T071500Z.dump",
    ]);
  });

  it("honours a custom window and rejects invalid options", () => {
    const keys = ["production/flowbase-2026-10-10T000000Z.dump"];
    expect(retention(keys, ["--now", now, "--days", "7"]).keys).toEqual(keys);
    expect(retention(keys, ["--now", "not-a-date"]).status).toBe(2);
    expect(retention(keys, ["--now", now, "--days", "0"]).status).toBe(2);
  });
});

// The script tests need a POSIX bash (Linux CI, macOS). On Windows, `bash` is
// often missing or WSL, which cannot run these fake binaries, so they are skipped
// there with this reason instead of reporting a misleading result.
const posixShell = process.platform !== "win32";
const commandExists = (name: string) =>
  posixShell && spawnSync("bash", ["-c", `command -v ${name}`]).status === 0;

const SUPABASE = "https://project.storage.supabase.co/storage/v1/s3";
const OFFSITE = "https://acct-0123.r2.cloudflarestorage.com";
const writeDump = 'for a in "$@"; do [[ "$a" == --file=* ]] && echo dump > "${a#--file=}"; done; exit 0';

type Fakes = {
  pgDump?: string;
  pgRestore?: string;
  // What the restore check's count queries answer.
  tables?: number;
  migrations?: number;
  // Exit status of `aws s3 cp` for keys matching each bucket.
  supabaseUpload?: number;
  offsiteUpload?: number;
  age?: string;
  files?: string;
  listedKeys?: string[];
};

// Runs scripts/backup.sh with fake pg_dump, pg_restore, psql, age, aws and file
// backup that log their calls in order. Throws when the shell never ran the
// script to an exit code, so a launch failure can never satisfy a failure-path
// assertion.
function runBackup(fakes: Fakes = {}, shell = "bash", envOverrides: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "flowbase-backup-"));
  try {
    const log = join(dir, "calls.log");
    const ran = join(dir, "pg_dump.ran");
    const fake = (name: string, body: string) => {
      writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(dir, name), 0o755);
    };
    const { tables, migrations } = expectedCounts();
    fake("pg_dump", `: > "${ran}"\n${fakes.pgDump ?? writeDump}`);
    fake("pg_restore", `echo "pg_restore $*" >> "${log}"\n${fakes.pgRestore ?? "exit 0"}`);
    fake(
      "psql",
      `case "$*" in
  *information_schema.tables*) echo ${fakes.tables ?? tables} ;;
  *__drizzle_migrations*) echo ${fakes.migrations ?? migrations} ;;
  *) echo "psql prepare" >> "${log}" ;;
esac`,
    );
    // Fake age: logs its arguments and writes a marked copy of the input.
    fake(
      "age",
      fakes.age ??
        `echo "age $*" >> "${log}"
out=""; prev=""; for a in "$@"; do [[ "$prev" == --output ]] && out="$a"; prev="$a"; done
{ echo "age-encrypted"; cat "\${@: -1}"; } > "$out"`,
    );
    fake(
      "aws",
      `echo "aws $* key=$AWS_ACCESS_KEY_ID region=$AWS_DEFAULT_REGION" >> "${log}"
if [[ "$1 $2" == "s3 cp" ]]; then
  [[ "$*" == *"s3://backups/"* ]] && exit ${fakes.supabaseUpload ?? 0}
  [[ "$*" == *"s3://flowbase-backups/"* ]] && exit ${fakes.offsiteUpload ?? 0}
fi
if [[ "$1 $2" == "s3api list-objects-v2" ]]; then printf '%s\\t' ${(fakes.listedKeys ?? []).map((k) => `'${k}'`).join(" ")}; echo; fi`,
    );
    writeFileSync(
      join(dir, "files.mjs"),
      fakes.files ??
        `import { appendFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, "files backup\\n");
writeFileSync(process.argv[3], JSON.stringify({ seen: 4, copied: 2, skipped: 2, failed: 0 }));`,
    );
    const result = spawnSync(shell, [join(root, "scripts/backup.sh")], {
      encoding: "utf8",
      // An override of undefined removes that variable.
      env: Object.fromEntries(Object.entries({
        PATH: `${dir}:${process.env.PATH ?? ""}`,
        DATABASE_URL: "postgres://example",
        SUPABASE_S3_ENDPOINT: SUPABASE,
        SUPABASE_S3_REGION: "us-east-1",
        SUPABASE_S3_ACCESS_KEY_ID: "supabase-id",
        SUPABASE_S3_SECRET_ACCESS_KEY: "supabase-secret",
        BACKUP_AGE_RECIPIENT: "age1examplerecipient",
        OFFSITE_R2_ACCOUNT_ID: "acct-0123",
        OFFSITE_R2_ACCESS_KEY_ID: "offsite-id",
        OFFSITE_R2_SECRET_ACCESS_KEY: "offsite-secret",
        RESTORE_CHECK_DATABASE_URL: "postgres://throwaway",
        BACKUP_FILES_SCRIPT: join(dir, "files.mjs"),
        ...envOverrides,
      }).filter(([, value]) => value !== undefined)),
    });
    if (result.error || typeof result.status !== "number") {
      throw new Error(
        `scripts/backup.sh did not run to an exit code with "${shell}" ` +
          `(${result.error?.message ?? `signal ${result.signal}`}). ` +
          "These tests need a POSIX bash on PATH (Linux CI or macOS).",
      );
    }
    const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, dumpRan: existsSync(ran), calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const uploads = (calls: string[]) => calls.filter((call) => call.startsWith("aws s3 cp "));

describe("backup test harness", () => {
  it("fails loudly instead of returning a status when the shell cannot launch", () => {
    expect(() => runBackup({}, join(tmpdir(), "flowbase-missing-bash"))).toThrow(
      /did not run to an exit code/,
    );
  });
});

describe.skipIf(!posixShell)("backup script (needs a POSIX bash, skipped on Windows)", () => {
  it("exits non-zero and uploads nothing when the dump fails", () => {
    const result = runBackup({ pgDump: "exit 1" });
    expect(result.dumpRan).toBe(true);
    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toContain("pg_dump failed; nothing was uploaded.");
    expect(result.calls).toEqual([]);
  });

  it("exits non-zero and uploads nothing when the dump is empty", () => {
    const writeEmpty = 'for a in "$@"; do [[ "$a" == --file=* ]] && : > "${a#--file=}"; done; exit 0';
    const result = runBackup({ pgDump: writeEmpty });
    expect(result.dumpRan).toBe(true);
    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toContain("pg_dump produced an empty file; nothing was uploaded.");
    expect(result.calls).toEqual([]);
  });

  it("checks, encrypts, uploads the same object to both buckets, expires old dumps, then backs up files", () => {
    const old = keyAt(Date.now() - 31 * DAY);
    const oldEncrypted = `${keyAt(Date.now() - 32 * DAY)}.age`;
    const recent = `${keyAt(Date.now() - 2 * DAY)}.age`;
    const { status, calls, stdout } = runBackup({ listedKeys: [old, oldEncrypted, recent, "production/readme.txt"] });
    expect(status).toBe(0);
    const steps = calls.map((call) => call.split(" ").slice(0, 3).join(" "));
    expect(steps).toEqual([
      "psql prepare",
      expect.stringMatching(/^pg_restore --no-owner --no-privileges/),
      "age --encrypt --recipient",
      "aws s3 cp",
      "aws s3 cp",
      "aws s3api list-objects-v2",
      "aws s3 rm",
      "aws s3 rm",
      "files backup",
    ]);
    expect(calls[1]).toContain("--exit-on-error --dbname postgres://throwaway");
    expect(calls[2]).toMatch(/^age --encrypt --recipient age1examplerecipient --output \S+\.dump\.age \S+\.dump$/);
    const [supabase, offsite] = uploads(calls);
    const key = /s3:\/\/backups\/(production\/flowbase-\d{4}-\d{2}-\d{2}T\d{6}Z\.dump\.age) /.exec(supabase)?.[1];
    expect(key).toBeDefined();
    expect(supabase).toContain(`--endpoint-url ${SUPABASE}`);
    expect(supabase).toContain("key=supabase-id region=us-east-1");
    expect(offsite).toContain(`s3://flowbase-backups/${key} --endpoint-url ${OFFSITE}`);
    expect(offsite).toContain("key=offsite-id region=auto");
    // Both uploads send the encrypted file; nothing plain leaves the runner.
    expect(supabase.split(" ")[3]).toBe(offsite.split(" ")[3]);
    expect(supabase.split(" ")[3]).toMatch(/\.dump\.age$/);
    expect(calls[5]).toContain("--bucket backups --prefix production/");
    expect(calls.slice(6, 8)).toEqual([
      `aws s3 rm s3://backups/${old} --endpoint-url ${SUPABASE} --only-show-errors key=supabase-id region=us-east-1`,
      `aws s3 rm s3://backups/${oldEncrypted} --endpoint-url ${SUPABASE} --only-show-errors key=supabase-id region=us-east-1`,
    ]);
    expect(calls.some((call) => call.includes("flowbase-backups") && !call.startsWith("aws s3 cp"))).toBe(false);
    expect(stdout).toContain("Restore check passed");
    expect(stdout).toContain(`Backup complete: ${key}`);
  });

  // Each setting is required by name; nothing is dumped or uploaded without it.
  for (const name of [
    "SUPABASE_S3_ENDPOINT", "SUPABASE_S3_REGION", "SUPABASE_S3_ACCESS_KEY_ID", "SUPABASE_S3_SECRET_ACCESS_KEY",
    "BACKUP_AGE_RECIPIENT", "OFFSITE_R2_ACCOUNT_ID", "OFFSITE_R2_ACCESS_KEY_ID", "OFFSITE_R2_SECRET_ACCESS_KEY",
    "RESTORE_CHECK_DATABASE_URL",
  ])
    it(`fails naming ${name} when it is missing`, () => {
      const result = runBackup({}, "bash", { [name]: undefined });
      expect(result.status).toBeGreaterThan(0);
      expect(result.stderr).toContain(`${name} is required`);
      expect(result.dumpRan).toBe(false);
      expect(result.calls).toEqual([]);
    });

  it("explains that it never uploads a plain dump when BACKUP_AGE_RECIPIENT is missing", () => {
    expect(runBackup({}, "bash", { BACKUP_AGE_RECIPIENT: "" }).stderr).toContain(
      "BACKUP_AGE_RECIPIENT is required: dumps are only ever uploaded encrypted",
    );
  });

  it("uploads nothing when encryption fails", () => {
    const result = runBackup({ age: "exit 1" });
    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toContain("age encryption failed; nothing was uploaded.");
    expect(uploads(result.calls)).toEqual([]);
  });

  it("still uploads off-site and backs up files when the Supabase upload fails, then fails the run", () => {
    const result = runBackup({ supabaseUpload: 1 });
    expect(result.status).toBeGreaterThan(0);
    expect(uploads(result.calls)).toHaveLength(2);
    // No retention without a successful upload.
    expect(result.calls.some((call) => call.startsWith("aws s3api"))).toBe(false);
    expect(result.calls.at(-1)).toBe("files backup");
    expect(result.stderr).toContain("upload to Supabase Storage failed");
  });

  it("keeps the Supabase copy and its retention when the off-site upload fails, then fails the run", () => {
    const result = runBackup({ offsiteUpload: 1 });
    expect(result.status).toBeGreaterThan(0);
    expect(uploads(result.calls)).toHaveLength(2);
    expect(result.calls.some((call) => call.startsWith("aws s3api list-objects-v2"))).toBe(true);
    expect(result.calls.some((call) => call.startsWith("aws s3 rm") && call.includes("flowbase-backups"))).toBe(false);
    expect(result.stderr).toContain("off-site upload failed");
  });

  it("fails the run but still encrypts and uploads when pg_restore fails", () => {
    const result = runBackup({ pgRestore: 'echo "pg_restore: from TOC entry 4123; 1259 16390 TABLE public leads flowbase" >&2; exit 1' });
    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toContain("restore check: pg_restore failed (from TOC entry 4123; 1259 16390 TABLE public leads");
    expect(uploads(result.calls)).toHaveLength(2);
  });

  it("fails the run with the reason when the dump lacks the latest migration", () => {
    const { migrations } = expectedCounts();
    const result = runBackup({ migrations: migrations - 1 });
    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toContain(
      `restore check: ${migrations - 1} migrations restored, the commit has ${migrations}`,
    );
    expect(uploads(result.calls)).toHaveLength(2);
  });

  it("passes when production already has a migration newer than the pinned commit", () => {
    const { migrations } = expectedCounts();
    expect(runBackup({ migrations: migrations + 1 }).status).toBe(0);
  });

  it("fails the run after the database backup when the file backup fails", () => {
    const result = runBackup({ files: "process.exit(1);" });
    expect(result.status).toBeGreaterThan(0);
    expect(uploads(result.calls)).toHaveLength(2);
    expect(result.stderr).toContain("file backup failed");
  });

  it("reads R2 settings only for the off-site copy", () => {
    const script = read("scripts/backup.sh");
    expect(script).not.toMatch(/(?<!OFFSITE_)R2_/);
    expect(script).toContain("$OFFSITE_R2_ACCOUNT_ID.r2.cloudflarestorage.com");
  });
});

// Encryption with the real age: a throwaway key pair made for this test
// only. Runs where age is installed (macOS with Homebrew, CI images that ship it);
// the fake-binary tests above cover the order everywhere else.
describe.skipIf(!commandExists("age") || !commandExists("age-keygen"))("backup encryption with age", () => {
  it("uploads one encrypted object to both buckets that only the private key decrypts", () => {
    const dir = mkdtempSync(join(tmpdir(), "flowbase-age-"));
    try {
      const key = join(dir, "throwaway.key");
      expect(spawnSync("age-keygen", ["-o", key]).status).toBe(0);
      const recipient = /age1[0-9a-z]+/.exec(readFileSync(key, "utf8"))![0];
      const bin = join(dir, "bin");
      spawnSync("mkdir", [bin]);
      const fake = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
        chmodSync(join(bin, name), 0o755);
      };
      fake("pg_dump", 'for a in "$@"; do [[ "$a" == --file=* ]] && printf "PGDMP synthetic dump" > "${a#--file=}"; done; exit 0');
      fake("pg_restore", "exit 0");
      fake("psql", "echo 100000");
      fake("aws", `[[ "$1 $2" == "s3 cp" ]] && cp "$3" "${dir}/$(echo "$4" | cut -d/ -f3).bin"; exit 0`);
      writeFileSync(join(dir, "files.mjs"), "");
      const result = spawnSync("bash", [join(root, "scripts/backup.sh")], {
        encoding: "utf8",
        env: {
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          DATABASE_URL: "postgres://example",
          SUPABASE_S3_ENDPOINT: SUPABASE,
          SUPABASE_S3_REGION: "us-east-1",
          SUPABASE_S3_ACCESS_KEY_ID: "id",
          SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
          BACKUP_AGE_RECIPIENT: recipient,
          OFFSITE_R2_ACCOUNT_ID: "acct",
          OFFSITE_R2_ACCESS_KEY_ID: "id",
          OFFSITE_R2_SECRET_ACCESS_KEY: "secret",
          RESTORE_CHECK_DATABASE_URL: "postgres://throwaway",
          BACKUP_FILES_SCRIPT: join(dir, "files.mjs"),
        },
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const supabase = readFileSync(join(dir, "backups.bin"));
      expect(readFileSync(join(dir, "flowbase-backups.bin")).equals(supabase)).toBe(true);
      expect(supabase.toString("latin1")).not.toContain("PGDMP");
      const decrypted = spawnSync("age", ["-d", "-i", key, join(dir, "backups.bin")], { encoding: "utf8" });
      expect(decrypted.stdout).toBe("PGDMP synthetic dump");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("backup run report", () => {
  const env = {
    RUN_ID: "0b6f1c9e-2d3a-4c5b-9e8f-7a6b5c4d3e2f",
    RUN_STARTED_AT: "2026-12-08T07:15:04Z",
    RUN_STATUS: "failed",
    RUN_DUMP_BYTES: "5242880",
    RUN_RESTORE: "failed",
    RUN_TABLES: "128",
    RUN_EXPECTED_TABLES: "128",
    RUN_MIGRATIONS: "145",
    RUN_EXPECTED_MIGRATIONS: "146",
    RUN_FILES_COPIED: "2",
    RUN_FILES_FAILED: "0",
    RUN_ERROR: "restore check: 145 migrations restored, the commit has 146",
  };

  it("counts the committed schema's tables and migrations", () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json"));
    const { tables, migrations } = expectedCounts();
    expect(migrations).toBe(journal.entries.length);
    expect(tables).toBeGreaterThan(100);
  });

  it("builds a body the strict backup-runs schema accepts", () => {
    const body = reportBody(env, new Date("2026-12-08T07:21:40Z"));
    expect(backupRunSchema.parse(body)).toEqual({
      runId: env.RUN_ID,
      startedAt: "2026-12-08T07:15:04Z",
      finishedAt: "2026-12-08T07:21:40.000Z",
      status: "failed",
      dumpBytes: 5242880,
      restore: "failed",
      tables: 128,
      expectedTables: 128,
      migrations: 145,
      expectedMigrations: 146,
      filesCopied: 2,
      filesFailed: 0,
      error: env.RUN_ERROR,
    });
    // pg_dump failed: no counts at all.
    expect(backupRunSchema.safeParse(reportBody({ RUN_STARTED_AT: env.RUN_STARTED_AT, RUN_RESTORE: "skipped" })).success).toBe(true);
  });

  it("posts with the backup token, and only warns when it can't report", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const ok = async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(null, { status: 202 });
    };
    expect(await sendReport({ ...env, INGEST_TOKEN_BACKUP: "backup-token", FLOWBASE_URL: "https://flowbase.example/" }, ok)).toBeNull();
    expect(sent[0].url).toBe("https://flowbase.example/api/ingest/backup-runs");
    expect(sent[0].init.headers).toMatchObject({ Authorization: "Bearer backup-token" });
    expect(JSON.parse(String(sent[0].init.body)).runId).toBe(env.RUN_ID);
    expect(await sendReport(env, ok)).toMatch(/INGEST_TOKEN_BACKUP is not set/);
    const refused = async () => new Response(null, { status: 401 });
    expect(await sendReport({ ...env, INGEST_TOKEN_BACKUP: "x" }, refused)).toMatch(/refused the backup report \(401\)/);
    const offline = async (): Promise<Response> => { throw new TypeError("fetch failed"); };
    expect(await sendReport({ ...env, INGEST_TOKEN_BACKUP: "x" }, offline)).toMatch(/Could not reach Flowbase/);
  });
});

describe("file backup under plain Node", () => {
  // The ops job runs scripts/backup-files.mjs with plain Node, which strips types
  // but resolves imports exactly as written. With no settings it must load its
  // TypeScript modules and stop naming the first missing one.
  it("loads its modules and names a missing setting", () => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(SUPABASE_S3_|OFFSITE_R2_)/.test(name)),
    );
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", "scripts/backup-files.mjs"],
      { cwd: root, encoding: "utf8", timeout: 30_000, env },
    );
    expect(result.stderr).toBe("File backup failed: SUPABASE_S3_ENDPOINT is required\n");
    expect(result.status).toBe(1);
  });
});

describe("ops backup template", () => {
  const template = read("ops-templates/backup.yml");
  const restore = read("docs/restore.md");
  const secretsTable = restore.slice(restore.indexOf("| Secret |"), restore.indexOf("6. Copy"));

  it("references secrets by name only", () => {
    const envValues = [...template.matchAll(/^\s+[A-Z][A-Z0-9_]+: (.+)$/gm)].map((m) => m[1]);
    const secretNames = [...template.matchAll(/\$\{\{ secrets\.([A-Z0-9_]+) \}\}/g)].map((m) => m[1]);
    expect(secretNames).toEqual([
      "FLOWBASE_READ_TOKEN",
      "FLOWBASE_PROD_DATABASE_URL",
      "SUPABASE_S3_ENDPOINT",
      "SUPABASE_S3_REGION",
      "SUPABASE_BACKUP_ACCESS_KEY_ID",
      "SUPABASE_BACKUP_SECRET_ACCESS_KEY",
      "BACKUP_AGE_RECIPIENT",
      "OFFSITE_R2_ACCOUNT_ID",
      "OFFSITE_R2_ACCESS_KEY_ID",
      "OFFSITE_R2_SECRET_ACCESS_KEY",
      "FLOWBASE_URL",
      "INGEST_TOKEN_BACKUP",
    ]);
    for (const value of envValues) {
      expect(value).toMatch(
        /^\$\{\{ secrets\.[A-Z0-9_]+ \}\}$|^(backups|flowbase-backups|files|throwaway)$|^\/usr\/lib\/postgresql\/17\/bin\/|^postgres:\/\/postgres:throwaway@localhost:5432\/postgres$/,
      );
    }
    // The only connection string written out is the job's own throwaway database.
    expect([...template.matchAll(/postgres(ql)?:\/\/\S+/g)].map((m) => m[0])).toEqual([
      "postgres://postgres:throwaway@localhost:5432/postgres",
    ]);
  });

  it("lists exactly the secrets the template reads in the docs/restore.md table", () => {
    expect(restore).toContain("ops-templates/backup.yml");
    const used = new Set([...template.matchAll(/\$\{\{ secrets\.([A-Z0-9_]+) \}\}/g)].map((m) => m[1]));
    const documented = new Set([...secretsTable.matchAll(/^\s*\| `([A-Z0-9_]+)` \|/gm)].map((m) => m[1]));
    expect(documented).toEqual(used);
  });

  it("restores from Supabase Storage or the off-site copy, after decrypting", () => {
    expect(restore).toContain("s3://backups/production/");
    expect(restore).toContain("s3://flowbase-backups/production/");
    expect(restore).toContain("age -d -i flowbase-backup.key");
    expect(restore.indexOf("age -d -i")).toBeLessThan(restore.indexOf("pg_restore --no-owner"));
    expect(restore).toContain("## Restore a file");
    expect(restore).toContain("## Restore all files");
  });

  it("runs the restore check in a Postgres 17 service with the 17 client tools, and installs age", () => {
    expect(template).toMatch(/services:\n\s+restore-check:\n\s+image: postgres:17\n/);
    expect(template).toContain("postgresql-client-17 age");
    expect(template).toContain("PG_RESTORE: /usr/lib/postgresql/17/bin/pg_restore");
    expect(template).toContain("node-version: 24");
    expect(template).toContain("repository: seethesy/Flowbase");
    expect(template).toContain("bash flowbase/scripts/backup.sh");
  });
});

describe("ops templates check out a pinned commit with a read token", () => {
  // Returns the `with:` block of the actions/checkout step.
  const checkout = (path: string) => {
    const template = read(path);
    const step = template.slice(template.indexOf("uses: actions/checkout@"));
    return step.slice(0, step.search(/\n\s+- /));
  };

  for (const path of ["ops-templates/backup.yml", "ops-templates/collector.yml"]) {
    it(`${path} checks out a full commit SHA with FLOWBASE_READ_TOKEN`, () => {
      const step = checkout(path);
      expect(step).toContain("repository: seethesy/Flowbase");
      expect(step).toMatch(/\n\s+ref: [0-9a-f]{40}\n/);
      expect(read(path)).not.toContain("ops-v1");
      expect(step).toContain("token: ${{ secrets.FLOWBASE_READ_TOKEN }}");
      expect(step).toContain("persist-credentials: false");
    });
  }

  it("documents one procedure: commit the reviewed SHA in the ops repo", () => {
    for (const path of ["docs/restore.md", "collector/README.md"]) {
      expect(read(path)).toContain("Update the scripts the ops repo runs");
      expect(read(path)).not.toMatch(/move the tag|git tag -f|refs\/tags\/ops-v1 *$/m);
    }
    const restore = read("docs/restore.md");
    expect(restore).toContain("git rev-parse origin/main");
    expect(restore).not.toContain("git push origin -f refs/tags/ops-v1");
    expect(restore).not.toMatch(/Make sure the `ops-v1` tag exists/);
  });
});
