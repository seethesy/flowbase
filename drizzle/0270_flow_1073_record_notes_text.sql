-- FLOW-1073, FLOW-1074: the plain notes of tasks, influencers, clients, vendors,
-- inventory items (a rental's Notes) and the Marketing tabs become each one's
-- first Company note, one paragraph per line, archived records included. A
-- record with no text gets no note. The note is dated and signed by the audit
-- row that wrote the text, else by the record's creation; a tab's by its last
-- save. Each note gets the audit row its History reads.
-- tasks.notes, influencers.notes, clients.notes, vendors.notes,
-- inventory_rental_details.notes and area_notes keep what they held; nothing
-- reads or writes them from here on.
CREATE OR REPLACE FUNCTION pg_temp.note_of(value text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('type', 'doc', 'content', jsonb_agg(
    CASE WHEN line = '' THEN jsonb_build_object('type', 'paragraph')
      ELSE jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', line))) END
    ORDER BY nth))
  FROM regexp_split_to_table(btrim(replace(value, E'\r', ''), E' \t\n'), E'\n') WITH ORDINALITY AS lines(line, nth)
$$;--> statement-breakpoint
-- When the text was written and by whom: the newest audit row of the record
-- that set it (under `nested` for a rental's details), else the record's own
-- creation.
CREATE OR REPLACE FUNCTION pg_temp.note_written(entity text, record uuid, nested text, value text, made_at timestamptz, made_by uuid)
RETURNS TABLE ("at" timestamptz, "by" uuid) LANGUAGE sql STABLE AS $$
  SELECT coalesce(w."created_at", made_at), CASE WHEN w."id" IS NULL THEN made_by ELSE w."created_by" END
  FROM (SELECT 1) one
  LEFT JOIN LATERAL (
    SELECT a."id", a."created_at", a."created_by" FROM "audit_log" a
    WHERE a."entity_type" = entity AND a."entity_id" = record
      AND CASE WHEN nested IS NULL THEN a."changes" -> 'notes' ->> 'after' ELSE a."changes" -> nested -> 'after' ->> 'notes' END = value
      AND CASE WHEN nested IS NULL THEN a."changes" -> 'notes' ->> 'before' ELSE a."changes" -> nested -> 'before' ->> 'notes' END IS DISTINCT FROM value
    ORDER BY a."created_at" DESC, a."id" DESC LIMIT 1
  ) w ON true
$$;--> statement-breakpoint
CREATE TEMP TABLE "carried_notes" AS
SELECT 'task:' || t."id" AS "source", 'Task notes' AS "title", pg_temp.note_of(t."notes") AS "content", w."at", w."by",
  t."id" AS "task_id", NULL::uuid AS "influencer_id", NULL::uuid AS "client_id", NULL::uuid AS "vendor_id", NULL::uuid AS "item_id", NULL::text AS "tab"
FROM "tasks" t, pg_temp.note_written('task', t."id", NULL, t."notes", t."created_at", t."created_by") w
WHERE t."notes" ~ '\S'
UNION ALL
SELECT 'influencer:' || i."id", 'Influencer notes', pg_temp.note_of(i."notes"), w."at", w."by", NULL, i."id", NULL, NULL, NULL, NULL
FROM "influencers" i, pg_temp.note_written('influencer', i."id", NULL, i."notes", i."created_at", i."created_by") w
WHERE i."notes" ~ '\S'
UNION ALL
SELECT 'client:' || c."id", 'Client notes', pg_temp.note_of(c."notes"), w."at", w."by", NULL, NULL, c."id", NULL, NULL, NULL
FROM "clients" c, pg_temp.note_written('client', c."id", NULL, c."notes", c."created_at", c."created_by") w
WHERE c."notes" ~ '\S'
UNION ALL
SELECT 'vendor:' || v."id", 'Vendor notes', pg_temp.note_of(v."notes"), w."at", w."by", NULL, NULL, NULL, v."id", NULL, NULL
FROM "vendors" v, pg_temp.note_written('vendor', v."id", NULL, v."notes", v."created_at", v."created_by") w
WHERE v."notes" ~ '\S'
UNION ALL
SELECT 'item:' || r."item_id", 'Item notes', pg_temp.note_of(r."notes"), w."at", w."by", NULL, NULL, NULL, NULL, r."item_id", NULL
FROM "inventory_rental_details" r, pg_temp.note_written('inventory_item', r."item_id", 'rental', r."notes", r."created_at", r."created_by") w
WHERE r."notes" ~ '\S'
UNION ALL
SELECT 'tab:' || n."key", 'Tab notes', pg_temp.note_of(n."body"), n."updated_at", coalesce(n."updated_by", n."created_by"), NULL, NULL, NULL, NULL, NULL, n."key"
FROM "area_notes" n
WHERE n."body" ~ '\S';--> statement-breakpoint
INSERT INTO "notes_docs" ("title", "content", "source", "task_id", "influencer_id", "client_id", "vendor_id", "item_id", "tab",
  "created_at", "created_by", "updated_at", "updated_by")
SELECT "title", "content", "source", "task_id", "influencer_id", "client_id", "vendor_id", "item_id", "tab", "at", "by", "at", "by"
FROM "carried_notes"
ON CONFLICT ("source") DO NOTHING;--> statement-breakpoint
INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'notes_doc', n."id", 'create',
  jsonb_build_object('content', jsonb_build_object('before', 'null'::jsonb, 'after', n."content"),
    'title', jsonb_build_object('before', NULL, 'after', n."title")),
  n."created_at", n."created_at", n."created_by", n."created_by"
FROM "notes_docs" n
JOIN "carried_notes" c ON c."source" = n."source"
WHERE NOT EXISTS (SELECT 1 FROM "audit_log" a WHERE a."entity_type" = 'notes_doc' AND a."entity_id" = n."id");--> statement-breakpoint
DROP TABLE "carried_notes";
