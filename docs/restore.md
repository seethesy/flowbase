# Backups and restore

Every night Flowbase dumps production, proves the dump restores, encrypts it with [age](https://age-encryption.org) and stores it twice: in the private Supabase Storage bucket `backups` of the `flowbase-prod` project (30 days, ADR-28) and off-site in the Cloudflare R2 bucket `flowbase-backups` (30-day bucket lock). The same run copies new and changed uploaded files to `files/` in the off-site bucket. The job runs from the private ops repo, never from Flowbase's own Actions (ADR-26), and reports each run to Flowbase.

Things to know about where the backups live:

- Supabase Pro also keeps 7 days of daily database backups of `flowbase-prod` (dashboard → Database → Backups). Neither those nor the dumps include uploaded files, and Storage keeps no object versions; the off-site `files/` copy ([Uploaded files](#uploaded-files)) is the only backup of files.
- The `backups` bucket is inside the production project: if `flowbase-prod` is deleted, those dumps and the daily backups go with it. The off-site copy in R2 doesn't depend on Supabase, and its token can't delete anything early, so it is the one to restore from then.
- Dumps are encrypted to an age public key. Only its private key (`flowbase-backup.key`) can read them. The developer keeps it in a password manager and on an offline copy, and nowhere else: never in GitHub, Cloudflare, Supabase or chat. **If the private key is lost, the encrypted backups can't be read.**

## What a backup contains

- `scripts/backup.sh` runs `pg_dump` in custom format (compressed) against `DATABASE_URL`, encrypts the file with `age` and uploads it as `production/flowbase-<UTC time>.dump.age` to both buckets, for example `production/flowbase-2026-12-08T071503Z.dump.age`. Older, unencrypted dumps are plain `production/flowbase-<UTC time>.dump`.
- It dumps the `public` schema (application tables) and the `drizzle` schema (migration history). Supabase-managed schemas (`auth`, `storage`, extensions) are not included; the target Supabase project provides them, empty.
- **Sign-in accounts are therefore not in the backup.** Each person's row in `users` is linked to their Supabase Auth user (`users.auth_id`), and a new project has no Auth users. With the Worker's `SUPABASE_URL` on the new project, nobody who had signed in before can sign in: the sign-up hook accepts only pending invitations, and the Worker refuses an active account whose Auth user is a different one (`resolveUser` in `worker/records/settings/users.ts`). The restore steps below don't solve this.
- Without `BACKUP_AGE_RECIPIENT` the script refuses to start, so it can never upload a plain dump. If `pg_dump` fails or writes an empty file, or encryption fails, it exits non-zero and uploads nothing.
- Both uploads are always tried. If either fails, the run is red; a copy that did upload stays.
- After a successful upload to `backups`, it deletes only its own dumps there (`flowbase-<time>.dump` and `flowbase-<time>.dump.age` keys under the prefix) whose name time is more than 30 days old. Other objects in the bucket are never touched. The date logic is in `scripts/backup-retention.mjs`. In `flowbase-backups` the script deletes nothing: the bucket lock keeps every object for 30 days and a lifecycle rule deletes it after 35.

## The nightly restore check

Before encrypting, the job restores the fresh dump into a throwaway Postgres 17 that runs inside the job (a service container that is deleted with it, never production). The throwaway database first gets what a Supabase project provides outside the dumped schemas: the `extensions` schema with `pg_trgm`, and the `anon`, `authenticated` and `service_role` roles. The check passes when:

- `pg_restore --exit-on-error` finishes without an error;
- the restored `public` schema has at least as many tables as the latest Drizzle snapshot (`drizzle/meta/*_snapshot.json`) of the commit the ops repo runs;
- `drizzle.__drizzle_migrations` has at least as many rows as `drizzle/meta/_journal.json` of that commit. More is fine: production may already run migrations merged after that commit.

A failed check makes the run red, and the dump is still encrypted and uploaded (a partial backup beats none). A failure means the dump can't be trusted for a restore: it stopped partway (the job log names the object it stopped at, never row data), or production is missing tables or migrations that the code expects. Check the job log, then restore the last dump whose check passed into a test project as below before relying on it.

Each run is reported to Flowbase as `POST /api/ingest/backup-runs` (bearer `INGEST_TOKEN_BACKUP`): start and finish time, `passed` or `failed`, dump size, the restore check's result with its table and migration counts, files copied and failed, and a short error summary; no business data. A Software Engineer reads them at `GET /api/admin/backup-runs` (alerts and the System Status card build on them). A failed report only prints a warning; the backup itself is unaffected.

## Uploaded files

After the database, the job runs `scripts/backup-files.mjs`. It lists the production `files` bucket and the off-site `files/` prefix, and copies every object whose key is new or whose size (or plain MD5 ETag) changed to `files/<key>` in `flowbase-backups`. Unchanged files aren't copied again, so a normal night copies only that day's uploads. It never deletes: a file deleted in Flowbase stays in the backup until the bucket's lifecycle rule removes it, 35 days after its last copy. The run prints seen, copied, unchanged and failed counts, lists each failed key, and is red if any copy failed. A file failure never blocks the database backup, which has already finished by then.

## Set up the nightly job (developer, once)

1. **Supabase bucket.** In the `flowbase-prod` Supabase project, open **Storage** and create a **private** bucket named `backups`. Then open **Storage → S3** (the S3 connection is already on), note the **endpoint** and **region**, and create an access key pair named `flowbase-nightly-backup` just for this job, so it can be revoked on its own. Supabase S3 keys are project-wide (every bucket, including `files`, which the file backup reads), so treat the pair like the secret key.
2. **Key pair.** On your own computer, run `age-keygen -o flowbase-backup.key`. Store the file in your password manager and on an offline copy. The line starting `# public key:` holds the recipient (`age1…`) for the secret below.
3. **Off-site bucket.** In Cloudflare → R2 → `flowbase-backups`, add a bucket lock rule (all objects, 30 days) and a lifecycle rule that deletes objects after 35 days. Create an R2 API token with **Object Read & Write** on `flowbase-backups` only. The lock is what stops that token deleting copies early.
4. **Ingest token.** Generate a long random token and set it as the production Worker secret `INGEST_TOKEN_BACKUP` (`npx wrangler secret put INGEST_TOKEN_BACKUP --env production`).
5. In the private ops repo, add these Actions secrets (names exactly as below), and delete the old `R2_ACCOUNT_ID`, `R2_BACKUP_ACCESS_KEY_ID` and `R2_BACKUP_SECRET_ACCESS_KEY` once the new job has run:

   | Secret | Value |
   | --- | --- |
   | `FLOWBASE_READ_TOKEN` | Fine-grained PAT with read-only access to `seethesy/Flowbase` contents. The collector uses the same secret (`collector/README.md`). |
   | `FLOWBASE_PROD_DATABASE_URL` | `flowbase-prod` connection string. GitHub runners have no IPv6, so use the session pooler string. |
   | `SUPABASE_S3_ENDPOINT` | `flowbase-prod` Storage S3 endpoint, `https://<project ref>.storage.supabase.co/storage/v1/s3` |
   | `SUPABASE_S3_REGION` | `flowbase-prod` region shown next to the endpoint (`us-east-1`) |
   | `SUPABASE_BACKUP_ACCESS_KEY_ID` | `flowbase-nightly-backup` access key ID |
   | `SUPABASE_BACKUP_SECRET_ACCESS_KEY` | `flowbase-nightly-backup` secret access key |
   | `BACKUP_AGE_RECIPIENT` | The public key (`age1…`) from step 2. Never the private key. |
   | `OFFSITE_R2_ACCOUNT_ID` | The Cloudflare account id that holds `flowbase-backups` |
   | `OFFSITE_R2_ACCESS_KEY_ID` | The step 3 R2 token's access key ID |
   | `OFFSITE_R2_SECRET_ACCESS_KEY` | The step 3 R2 token's secret access key |
   | `INGEST_TOKEN_BACKUP` | Same value as the Worker secret from step 4 |
   | `FLOWBASE_URL` | Optional. The Worker URL; defaults to `https://acecrm.cloud`. The collector uses the same secret. |

6. Copy `ops-templates/backup.yml` from Flowbase `main` to `.github/workflows/backup.yml` in the ops repo, replace the zeros after `ref:` with the reviewed `main` commit SHA (see [Update the scripts the ops repo runs](#update-the-scripts-the-ops-repo-runs)), and commit it.
7. Run it once with **Run workflow**. Confirm it is green, both buckets have a new `production/flowbase-*.dump.age`, `files/` in `flowbase-backups` holds the files, and the newest run in `GET /api/admin/backup-runs` says `restore: passed`. Then restore that dump once (below) to prove the key works.

The job runs nightly at 07:15 UTC and uses about 3 Actions minutes per run from the shared 2,000 free minutes.

## Update the scripts the ops repo runs

The ops workflows (`backup.yml` and `collector.yml`) check out Flowbase at a full 40-character commit SHA written in each workflow file in the private ops repo, never a tag or `main`. They run with production secrets, so a merged change to the scripts they run reaches them only after you review it and commit its SHA in the ops repo. A tag could be moved by anyone who can push to Flowbase; a SHA in the private ops repo changes only with a commit there.

1. Review what changed since the commit the ops repo runs (the `ref:` value in its workflow files, `<old sha>` below): `git fetch origin && git diff <old sha> origin/main -- scripts/backup.sh scripts/backup-retention.mjs scripts/backup-run.mjs scripts/backup-files.mjs worker/attachments/s3.ts worker/attachments/presign.ts worker/attachments/files-backup.ts drizzle/meta/ ops-templates/ collector/ shared/collector.ts shared/leads.ts shared/core-records.ts shared/sops.ts shared/schema-primitives.ts package.json package-lock.json`. The backup runs the four `scripts/backup*` files and the three `worker/attachments/` modules they import, and compares the restore with `drizzle/meta/`. Those `shared/` files are the ones `collector/src/main.ts` imports, directly or through each other; if the collector starts importing another `shared/` file, add it here. Plain Node runs the collector and the file backup and fails on a relative import without its `.ts` extension, so check that the reviewed commit's CI passed: `tests/leads/collector-node-imports.test.ts` and `tests/worker/backup.test.ts` load those imports the way Node does.
2. Get the reviewed commit's full SHA (`git rev-parse origin/main`, 40 characters). In the ops repo, put it after `ref:` in both `.github/workflows/backup.yml` and `.github/workflows/collector.yml`, and commit. If a template in `ops-templates/` itself changed, copy it to the ops repo again first, then put the SHA in.
3. Start each workflow once with **Run workflow** in the ops repo and check it passes.

## Restore into a Supabase project

Always restore into a new Supabase project (or one with no Flowbase tables yet), for drills and for real recovery alike. To recover production, restore into a new project and then point Flowbase at it (step 7). The damaged project stays untouched, so you can still copy data out of it.

1. **Pick the dump.** In the `flowbase-prod` Supabase dashboard, open **Storage** → `backups` → `production/` and download the newest `flowbase-*.dump.age` (or the last one before the incident). Or with the AWS CLI and a Storage S3 key pair of `flowbase-prod` (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`):

   ```sh
   aws s3 cp s3://backups/production/<file>.dump.age . \
     --endpoint-url https://<project-ref>.storage.supabase.co/storage/v1/s3 --region us-east-1
   ```

   When `flowbase-prod` is gone or its copy is damaged, take the same file from the off-site bucket: Cloudflare → R2 → `flowbase-backups` → `production/`, or `aws s3 cp s3://flowbase-backups/production/<file>.dump.age . --endpoint-url https://<account id>.r2.cloudflarestorage.com --region auto` with an R2 key that can read the bucket.

2. **Decrypt it** with the private key from your password manager, saved for the moment as `flowbase-backup.key`: `age -d -i flowbase-backup.key -o <file>.dump <file>.dump.age`. Delete the key file and the decrypted dump when the restore is done. An older plain `.dump` needs no decrypting.
3. **Check the file.** `pg_restore --list <file>.dump | head` must list Flowbase tables. Use `pg_restore` 17 or newer.
4. **Get the target connection string.** In the target Supabase project, open **Connect** and copy the session pooler string (or the direct string if your machine has IPv6). Call it `TARGET_URL`.
5. **Restore:**

   ```sh
   pg_restore --no-owner --no-privileges --dbname "$TARGET_URL" <file>.dump
   ```

   A message that schema `public` already exists is expected, because every Supabase project has one. Any other error means the restore is incomplete. If that happens, delete and recreate the target project, fix the cause and start again from step 4.

6. **Verify:**
   - `psql "$TARGET_URL" -c 'select count(*) from drizzle.__drizzle_migrations'` equals the number of entries in `drizzle/meta/_journal.json` on `main`.
   - Spot-check row counts of the main tables against what you expect.
   - Every restored table still has RLS on: `select relname from pg_class join pg_namespace n on n.oid = relnamespace where nspname = 'public' and relkind = 'r' and not relrowsecurity;` returns no rows.
7. **Point the Worker at it** (only when the restored project replaces production): update the production Hyperdrive config with the new connection string (`npx wrangler hyperdrive update d6486e8ab1314d8ca1dbf5addf1036d0 --connection-string "<string>"`), update the `DATABASE_URL` build variable in Workers Builds and `FLOWBASE_PROD_DATABASE_URL` in the ops repo, then check `/api/health` reports `database: "reachable"`. Files: [Restore all files](#restore-all-files) into the new project's `files` bucket. Sign-in: existing accounts don't carry over to a new project ([What a backup contains](#what-a-backup-contains)).

The restore drill before go-live is a manual task for the developer.

Both file restores below use the AWS CLI with two key pairs: an R2 key that can read `flowbase-backups` (Cloudflare → R2 → Manage API tokens) and a Storage S3 key of the project you restore into. Set `AWS_REQUEST_CHECKSUM_CALCULATION=when_required` while writing to Supabase Storage, which refuses the CLI's extra checksums. The CLI sets each file's content type from its name, which is how Flowbase's keys end (`.jpg`, `.pdf`, `.docx`).

## Restore a file

1. **Find its key.** Flowbase stores each file under a key that the database names: `select variant->>'key' from attachments cross join lateral jsonb_array_elements(variants) variant where file_name ilike '%<part of the name>%';` (proposal files: the `docx`/`pdf` `key` of `proposal_versions`). The backup holds it as `files/<key>`.
2. **Download it** with the R2 key: `aws s3 cp "s3://flowbase-backups/files/<key>" ./restored --endpoint-url https://<account id>.r2.cloudflarestorage.com --region auto`.
3. **Put it back** under the same key with the Storage key: `aws s3 cp ./restored "s3://files/<key>" --endpoint-url https://<project-ref>.storage.supabase.co/storage/v1/s3 --region us-east-1 --content-type <type, e.g. image/jpeg>`.
4. Open the record in Flowbase and check the file opens and downloads.

## Restore all files

1. With the R2 key: `aws s3 sync s3://flowbase-backups/files/ ./files-restore/ --endpoint-url https://<account id>.r2.cloudflarestorage.com --region auto`.
2. With the Storage key of the target project: `aws s3 sync ./files-restore/ s3://files/ --endpoint-url https://<project-ref>.storage.supabase.co/storage/v1/s3 --region us-east-1`.
3. Open a few records with photos and documents in Flowbase and check they open. The backup also holds files deleted in Flowbase during the last 35 days; nothing in the database names them, so Flowbase never shows them; they only take up storage.
