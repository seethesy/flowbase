#!/usr/bin/env bash
# Nightly Flowbase backup (ADR-28). Runs from the private ops repo
# (ops-templates/backup.yml); see docs/restore.md. Never run it with secrets in
# this repo. In order:
#   1. pg_dump the public and drizzle schemas.
#   2. Restore check: restore the plain dump into a throwaway Postgres
#      and compare its tables and migrations with this checkout.
#   3. Encrypt the dump with age to BACKUP_AGE_RECIPIENT. Nothing
#      unencrypted leaves the runner.
#   4. Upload it to the Supabase `backups` bucket and to the off-site R2 bucket,
# then delete expired dumps from the Supabase bucket only.
#   5. Copy new and changed uploaded files off-site.
#   6. Report the run to Flowbase.
# A failed check, upload or file copy doesn't stop the later steps; the run then
# exits 1 at the end. A failed dump or encryption stops it: nothing is uploaded.
#
# Required environment:
#   DATABASE_URL                   Postgres connection string to dump
#   SUPABASE_S3_ENDPOINT           Storage S3 endpoint, https://<ref>.storage.supabase.co/storage/v1/s3
#   SUPABASE_S3_REGION             the project's region, e.g. us-east-1
#   SUPABASE_S3_ACCESS_KEY_ID      Storage S3 access key ID
#   SUPABASE_S3_SECRET_ACCESS_KEY  Storage S3 secret access key
#   BACKUP_AGE_RECIPIENT           age public key (age1...); the private key stays offline
#   OFFSITE_R2_ACCOUNT_ID          Cloudflare account id of the off-site bucket
#   OFFSITE_R2_ACCESS_KEY_ID       R2 token that can write to the off-site bucket
#   OFFSITE_R2_SECRET_ACCESS_KEY   (its bucket lock stops it deleting copies early)
#   RESTORE_CHECK_DATABASE_URL     a throwaway Postgres database for the restore
#                                  check; its public and drizzle schemas are replaced
# Optional:
#   BACKUP_BUCKET         default backups
#   BACKUP_PREFIX         key prefix in both buckets, default production/
#   RETENTION_DAYS        default 30 (Supabase bucket only)
#   OFFSITE_BUCKET        default flowbase-backups
#   FILES_BUCKET          Supabase bucket of uploaded files, default files
#   FLOWBASE_URL          default https://acecrm.cloud
#   INGEST_TOKEN_BACKUP   without it the run isn't reported to Flowbase
#   PG_DUMP, PG_RESTORE, PSQL, AGE   binaries; the Postgres ones must match the server major version
#   BACKUP_FILES_SCRIPT   the file backup step, default scripts/backup-files.mjs
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${SUPABASE_S3_ENDPOINT:?SUPABASE_S3_ENDPOINT is required}"
: "${SUPABASE_S3_REGION:?SUPABASE_S3_REGION is required}"
: "${SUPABASE_S3_ACCESS_KEY_ID:?SUPABASE_S3_ACCESS_KEY_ID is required}"
: "${SUPABASE_S3_SECRET_ACCESS_KEY:?SUPABASE_S3_SECRET_ACCESS_KEY is required}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT is required: dumps are only ever uploaded encrypted}"
: "${OFFSITE_R2_ACCOUNT_ID:?OFFSITE_R2_ACCOUNT_ID is required}"
: "${OFFSITE_R2_ACCESS_KEY_ID:?OFFSITE_R2_ACCESS_KEY_ID is required}"
: "${OFFSITE_R2_SECRET_ACCESS_KEY:?OFFSITE_R2_SECRET_ACCESS_KEY is required}"
: "${RESTORE_CHECK_DATABASE_URL:?RESTORE_CHECK_DATABASE_URL is required}"
bucket="${BACKUP_BUCKET:-backups}"
prefix="${BACKUP_PREFIX:-production/}"
retention_days="${RETENTION_DAYS:-30}"
offsite_bucket="${OFFSITE_BUCKET:-flowbase-backups}"
pg_dump_bin="${PG_DUMP:-pg_dump}"
pg_restore_bin="${PG_RESTORE:-pg_restore}"
psql_bin="${PSQL:-psql}"
age_bin="${AGE:-age}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
files_script="${BACKUP_FILES_SCRIPT:-$script_dir/backup-files.mjs}"

export AWS_ACCESS_KEY_ID="$SUPABASE_S3_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$SUPABASE_S3_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="$SUPABASE_S3_REGION"
# Supabase Storage does not support the AWS CLI's default extra checksums
# (Content-MD5 / x-amz-checksum-*), so only send them when an API requires them.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
endpoint="${SUPABASE_S3_ENDPOINT%/}"
offsite_endpoint="https://$OFFSITE_R2_ACCOUNT_ID.r2.cloudflarestorage.com"

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
name="flowbase-$(date -u +%Y-%m-%dT%H%M%SZ).dump"
dump="$work_dir/$name"
encrypted="$dump.age"

# What the report says about this run (shared/backup-runs.ts).
export RUN_STARTED_AT RUN_DUMP_BYTES=0 RUN_RESTORE=skipped RUN_TABLES="" RUN_EXPECTED_TABLES=""
export RUN_MIGRATIONS="" RUN_EXPECTED_MIGRATIONS="" RUN_FILES_COPIED=0 RUN_FILES_FAILED=0
RUN_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
errors=()

# Reports the run (never fails it), lists what went wrong and exits.
finish() {
  local status=passed joined=""
  if ((${#errors[@]})); then
    status=failed
    joined="$(printf '%s; ' "${errors[@]}")"
  fi
  RUN_STATUS="$status" RUN_ERROR="${joined%; }" node "$script_dir/backup-run.mjs" report || true
  if [[ "$status" == failed ]]; then
    echo "Backup finished with errors:" >&2
    printf '  - %s\n' "${errors[@]}" >&2
    exit 1
  fi
  echo "Backup complete: $prefix$name.age"
  exit 0
}

# 1. Dump. Custom format is compressed (level 9) and restores with pg_restore.
# Only Flowbase's schemas: public (application tables) and drizzle (migration
# history). Supabase-managed schemas are recreated by the target project.
echo "Dumping database to $name"
if ! "$pg_dump_bin" --format=custom --compress=9 --no-owner --no-privileges \
  --schema=public --schema=drizzle --file="$dump" "$DATABASE_URL"; then
  echo "pg_dump failed; nothing was uploaded." >&2
  errors+=("pg_dump failed; nothing was uploaded")
  finish
fi
if [[ ! -s "$dump" ]]; then
  echo "pg_dump produced an empty file; nothing was uploaded." >&2
  errors+=("pg_dump produced an empty file; nothing was uploaded")
  finish
fi
RUN_DUMP_BYTES="$(wc -c < "$dump" | tr -d ' ')"

# 2. Restore check, on the plain dump before it is encrypted. The
# throwaway database gets what Supabase provides outside the dumped schemas: the
# extensions schema with pg_trgm and the API roles.
restore_check() {
  local log="$work_dir/restore.log" expected
  RUN_RESTORE=failed
  if ! "$psql_bin" "$RESTORE_CHECK_DATABASE_URL" -q -v ON_ERROR_STOP=1 \
    -c "drop schema if exists public cascade" -c "drop schema if exists drizzle cascade" \
    -c "create schema if not exists extensions" \
    -c "create extension if not exists pg_trgm with schema extensions" \
    -c "do \$\$ begin
          if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
          if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
          if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
        end \$\$" >"$log" 2>&1; then
    cat "$log" >&2
    errors+=("restore check: could not prepare the throwaway database")
    return
  fi
  if ! "$pg_restore_bin" --no-owner --no-privileges --exit-on-error \
    --dbname "$RESTORE_CHECK_DATABASE_URL" "$dump" >"$log" 2>&1; then
    # Only pg_restore's own lines: the object it stopped at, never row data.
    grep '^pg_restore: ' "$log" | cut -c1-300 >&2 || true
    local at
    at="$(grep -m1 -o 'from TOC entry [0-9]*; [0-9]* [0-9]* [A-Z][A-Z ]* [^ ]* [^ ]*' "$log" | cut -c1-160 || true)"
    errors+=("restore check: pg_restore failed${at:+ ($at)}")
    return
  fi
  RUN_TABLES="$("$psql_bin" "$RESTORE_CHECK_DATABASE_URL" -tAq -c \
    "select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'" \
    2>/dev/null || echo 0)"
  RUN_MIGRATIONS="$("$psql_bin" "$RESTORE_CHECK_DATABASE_URL" -tAq -c \
    "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null || echo 0)"
  expected="$(node "$script_dir/backup-run.mjs" expected)"
  RUN_EXPECTED_TABLES="${expected% *}"
  RUN_EXPECTED_MIGRATIONS="${expected#* }"
  # At least as many as the commit knows: production may already run newer
  # migrations than the commit the ops repo is pinned to.
  local problems=""
  ((RUN_TABLES >= RUN_EXPECTED_TABLES)) ||
    problems+="$RUN_TABLES public tables restored, the commit has $RUN_EXPECTED_TABLES; "
  ((RUN_MIGRATIONS >= RUN_EXPECTED_MIGRATIONS)) ||
    problems+="$RUN_MIGRATIONS migrations restored, the commit has $RUN_EXPECTED_MIGRATIONS; "
  if [[ -n "$problems" ]]; then
    errors+=("restore check: ${problems%; }")
    return
  fi
  RUN_RESTORE=passed
  echo "Restore check passed: $RUN_TABLES tables, $RUN_MIGRATIONS migrations."
}
echo "Restoring $name into the throwaway database"
restore_check
[[ "$RUN_RESTORE" == passed ]] || echo "Restore check failed; the dump is still encrypted and uploaded." >&2

# 3. Encrypt, then remove the plain dump.
if ! "$age_bin" --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$encrypted" "$dump" || [[ ! -s "$encrypted" ]]; then
  echo "age encryption failed; nothing was uploaded." >&2
  errors+=("age encryption failed; nothing was uploaded")
  finish
fi
rm -f "$dump"

# 4. Upload to both buckets. A failed upload doesn't undo or skip the other one.
key="$prefix$name.age"
uploaded=false
echo "Uploading s3://$bucket/$key"
if aws s3 cp "$encrypted" "s3://$bucket/$key" --endpoint-url "$endpoint" --only-show-errors; then
  uploaded=true
else
  errors+=("upload to Supabase Storage failed")
fi
echo "Uploading the off-site copy to $offsite_bucket/$key"
if ! AWS_ACCESS_KEY_ID="$OFFSITE_R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$OFFSITE_R2_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto aws s3 cp "$encrypted" "s3://$offsite_bucket/$key" \
  --endpoint-url "$offsite_endpoint" --only-show-errors; then
  errors+=("off-site upload failed")
fi

# Retention: only after a successful upload, only keys this script wrote, only
# in the Supabase bucket. The off-site bucket's lock and lifecycle rule expire
# its copies; its key can't delete them.
retention() {
  local keys expired
  keys="$(aws s3api list-objects-v2 --bucket "$bucket" --prefix "$prefix" \
    --endpoint-url "$endpoint" --query 'Contents[].Key' --output text)" || return 1
  [[ "$keys" == "None" ]] && keys=""
  expired="$(printf '%s\n' "$keys" | tr '\t' '\n' |
    node "$script_dir/backup-retention.mjs" --days "$retention_days")" || return 1
  while IFS= read -r old; do
    [[ -z "$old" ]] && continue
    echo "Deleting expired backup $old"
    aws s3 rm "s3://$bucket/$old" --endpoint-url "$endpoint" --only-show-errors || return 1
  done <<< "$expired"
}
if [[ "$uploaded" == true ]] && ! retention; then
  errors+=("deleting expired dumps failed")
fi

# 5. Uploaded files, after the database so a file failure never
# blocks the database backup.
echo "Backing up uploaded files"
summary="$work_dir/files.json"
if ! node "$files_script" --summary "$summary"; then
  errors+=("file backup failed")
fi
if [[ -s "$summary" ]]; then
  RUN_FILES_COPIED="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).copied)' "$summary")"
  RUN_FILES_FAILED="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).failed)' "$summary")"
fi

# 6. Report and exit.
finish
