ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_place_check";--> statement-breakpoint
ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_pinned_check";--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "staff_id" uuid;--> statement-breakpoint
CREATE INDEX "notes_docs_staff_idx" ON "notes_docs" USING btree ("staff_id");--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_place_check" CHECK (case when "notes_docs"."space" = 'personal'
      then "notes_docs"."owner_id" is not null and num_nonnulls("notes_docs"."page", "notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id") = 1
      else "notes_docs"."owner_id" is null and "notes_docs"."page" is null and num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id") <= 1 end);--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_pinned_check" CHECK (not "notes_docs"."pinned" or num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id") = 0);--> statement-breakpoint
-- The notes about each person become their first Company note, "Staff notes",
-- deleted people included. Its saved versions come from the person's audit rows
-- that wrote notes, with who and when. Text no audit row holds is a version of its
-- own, dated when the person was added, or last changed when it follows audited
-- ones. A person with no text gets no note. users.notes keeps what it held; nothing
-- reads or writes it from here on.
CREATE FUNCTION pg_temp.staff_note_of(value text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('type', 'doc', 'content', jsonb_agg(
    CASE WHEN line = '' THEN jsonb_build_object('type', 'paragraph')
      ELSE jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', line))) END
    ORDER BY nth))
  FROM regexp_split_to_table(value, E'\r?\n') WITH ORDINALITY AS lines(line, nth)
$$;--> statement-breakpoint
CREATE TEMP TABLE "staff_note_versions" ON COMMIT DROP AS
WITH "audited" AS (
  SELECT u."id" AS "staff_id", a."changes" -> 'notes' ->> 'after' AS "text", a."created_at" AS "at", a."created_by" AS "by",
    row_number() OVER (PARTITION BY u."id" ORDER BY a."created_at", a."id") AS "nth",
    row_number() OVER (PARTITION BY u."id" ORDER BY a."created_at" DESC, a."id" DESC) AS "nth_last"
  FROM "users" u
  JOIN "audit_log" a ON a."entity_type" = 'user' AND a."entity_id" = u."id" AND a."changes" -> 'notes' ->> 'after' ~ '\S'
  WHERE u."notes" ~ '\S'
), "texts" AS (
  SELECT "staff_id", "text", "at", "by", "nth" FROM "audited"
  UNION ALL
  SELECT u."id", u."notes",
    CASE WHEN a."at" IS NULL THEN u."created_at" ELSE greatest(u."updated_at", a."at") END,
    CASE WHEN a."at" IS NULL THEN u."created_by" ELSE coalesce(u."updated_by", u."created_by") END,
    coalesce(a."nth", 0) + 1
  FROM "users" u
  LEFT JOIN "audited" a ON a."staff_id" = u."id" AND a."nth_last" = 1
  WHERE u."notes" ~ '\S' AND a."text" IS DISTINCT FROM u."notes"
)
SELECT "staff_id", pg_temp.staff_note_of("text") AS "content", "at", "by", "nth",
  lag(pg_temp.staff_note_of("text")) OVER (PARTITION BY "staff_id" ORDER BY "nth") AS "before",
  "nth" = max("nth") OVER (PARTITION BY "staff_id") AS "newest"
FROM "texts";--> statement-breakpoint
INSERT INTO "notes_docs" ("title", "content", "source", "staff_id", "created_at", "created_by", "updated_at", "updated_by")
SELECT 'Staff notes', l."content", 'staff:' || l."staff_id", l."staff_id", f."at", f."by", l."at", l."by"
FROM "staff_note_versions" l
JOIN "staff_note_versions" f ON f."staff_id" = l."staff_id" AND f."nth" = 1
WHERE l."newest"
ON CONFLICT ("source") DO NOTHING;--> statement-breakpoint
INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'notes_doc', n."id", CASE WHEN v."nth" = 1 THEN 'create' ELSE 'update' END,
  jsonb_build_object('content', jsonb_build_object('before', coalesce(v."before", 'null'::jsonb), 'after', v."content"))
    || CASE WHEN v."nth" = 1 THEN jsonb_build_object('title', jsonb_build_object('before', NULL, 'after', n."title")) ELSE '{}'::jsonb END,
  v."at", v."at", v."by", v."by"
FROM "staff_note_versions" v
JOIN "notes_docs" n ON n."source" = 'staff:' || v."staff_id";
