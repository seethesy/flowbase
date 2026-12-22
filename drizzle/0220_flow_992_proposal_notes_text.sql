-- FLOW-992: each proposal's written notes become its first Company note,
-- "Proposal notes", deleted proposals included. Its saved versions come from the
-- proposal's audit rows that wrote notes, with who and when. Text no audit row
-- holds is a version of its own, dated when the proposal was made, or last
-- changed when it follows audited ones. A proposal with no text gets no note.
-- proposals.notes keeps what it held; nothing reads or writes it from here on.
CREATE FUNCTION pg_temp.note_of(value text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('type', 'doc', 'content', jsonb_agg(
    CASE WHEN line = '' THEN jsonb_build_object('type', 'paragraph')
      ELSE jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', line))) END
    ORDER BY nth))
  FROM regexp_split_to_table(value, E'\r?\n') WITH ORDINALITY AS lines(line, nth)
$$;--> statement-breakpoint
CREATE TEMP TABLE "proposal_note_versions" ON COMMIT DROP AS
WITH "audited" AS (
  SELECT p."id" AS "proposal_id", a."changes" -> 'notes' ->> 'after' AS "text", a."created_at" AS "at", a."created_by" AS "by",
    row_number() OVER (PARTITION BY p."id" ORDER BY a."created_at", a."id") AS "nth",
    row_number() OVER (PARTITION BY p."id" ORDER BY a."created_at" DESC, a."id" DESC) AS "nth_last"
  FROM "proposals" p
  JOIN "audit_log" a ON a."entity_type" = 'proposal' AND a."entity_id" = p."id" AND a."changes" -> 'notes' ->> 'after' ~ '\S'
  WHERE p."notes" ~ '\S'
), "texts" AS (
  SELECT "proposal_id", "text", "at", "by", "nth" FROM "audited"
  UNION ALL
  SELECT p."id", p."notes",
    CASE WHEN a."at" IS NULL THEN p."created_at" ELSE greatest(p."updated_at", a."at") END,
    CASE WHEN a."at" IS NULL THEN p."created_by" ELSE coalesce(p."updated_by", p."created_by") END,
    coalesce(a."nth", 0) + 1
  FROM "proposals" p
  LEFT JOIN "audited" a ON a."proposal_id" = p."id" AND a."nth_last" = 1
  WHERE p."notes" ~ '\S' AND a."text" IS DISTINCT FROM p."notes"
)
SELECT "proposal_id", pg_temp.note_of("text") AS "content", "at", "by", "nth",
  lag(pg_temp.note_of("text")) OVER (PARTITION BY "proposal_id" ORDER BY "nth") AS "before",
  "nth" = max("nth") OVER (PARTITION BY "proposal_id") AS "newest"
FROM "texts";--> statement-breakpoint
INSERT INTO "notes_docs" ("title", "content", "source", "proposal_id", "created_at", "created_by", "updated_at", "updated_by")
SELECT 'Proposal notes', l."content", 'proposal:' || l."proposal_id", l."proposal_id", f."at", f."by", l."at", l."by"
FROM "proposal_note_versions" l
JOIN "proposal_note_versions" f ON f."proposal_id" = l."proposal_id" AND f."nth" = 1
WHERE l."newest"
ON CONFLICT ("source") DO NOTHING;--> statement-breakpoint
INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'notes_doc', n."id", CASE WHEN v."nth" = 1 THEN 'create' ELSE 'update' END,
  jsonb_build_object('content', jsonb_build_object('before', coalesce(v."before", 'null'::jsonb), 'after', v."content"))
    || CASE WHEN v."nth" = 1 THEN jsonb_build_object('title', jsonb_build_object('before', NULL, 'after', n."title")) ELSE '{}'::jsonb END,
  v."at", v."at", v."by", v."by"
FROM "proposal_note_versions" v
JOIN "notes_docs" n ON n."source" = 'proposal:' || v."proposal_id";
