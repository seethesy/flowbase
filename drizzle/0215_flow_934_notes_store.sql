-- FLOW-934, FLOW-936: one notes store. A note belongs to a page, an event or a
-- lead, in the Company space or in its author's personal one. Each event's
-- notes become its first Company note, "Event notes", with their author and
-- saved versions; each lead's become its "Lead notes". events.event_notes and
-- leads.notes keep the text they held, and nothing reads or writes them from
-- here on.
CREATE TABLE "note_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"note_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"content" jsonb NOT NULL,
	"restored_from" timestamp with time zone,
	CONSTRAINT "note_versions_kind_check" CHECK ("note_versions"."kind" in ('create', 'edit', 'restore'))
);
--> statement-breakpoint
ALTER TABLE "note_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "space" text DEFAULT 'company' NOT NULL;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "page" text;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_note_id_notes_docs_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "note_versions_note_idx" ON "note_versions" USING btree ("note_id","created_at");--> statement-breakpoint
CREATE INDEX "notes_docs_event_idx" ON "notes_docs" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "notes_docs_lead_idx" ON "notes_docs" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "notes_docs_owner_idx" ON "notes_docs" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_space_check" CHECK ("notes_docs"."space" in ('company', 'personal'));--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_page_check" CHECK ("notes_docs"."page" in ('staffing', 'marketing', 'documents'));--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_place_check" CHECK (case when "notes_docs"."space" = 'personal'
      then "notes_docs"."owner_id" is not null and num_nonnulls("notes_docs"."page", "notes_docs"."event_id", "notes_docs"."lead_id") = 1
      else "notes_docs"."owner_id" is null and "notes_docs"."page" is null and num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id") <= 1 end);--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_personal_check" CHECK ("notes_docs"."space" <> 'personal' or (not "notes_docs"."pinned" and "notes_docs"."edit_roles" is null and "notes_docs"."source" is null));--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_pinned_check" CHECK (not "notes_docs"."pinned" or num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id") = 0);--> statement-breakpoint
-- 1. Each event's written notes as its first Company note. An event whose notes
--    hold no text gets none.
INSERT INTO "notes_docs" ("title", "content", "source", "event_id", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'Event notes', e."event_notes", 'event:' || e."id", e."id", e."created_at", e."updated_at", e."created_by", e."created_by"
FROM "events" e
WHERE jsonb_path_exists(e."event_notes", '$.**.text ? (@ like_regex "[^ \t\n]")')
ON CONFLICT ("source") DO NOTHING;--> statement-breakpoint
-- 2. Its saved versions, from the event's audit rows that changed the notes. The
--    first is the note's creation. Text older than the first of those rows (or
--    never audited) is a version of its own, dated when the event was made.
WITH "saved" AS (
  SELECT n."id" AS "note_id", a."id" AS "audit_id", a."created_at" AS "at", a."created_by" AS "by",
    a."changes" -> 'eventNotes' -> 'before' AS "before", a."changes" -> 'eventNotes' -> 'after' AS "after",
    a."changes" -> 'notesRestoredFrom' ->> 'after' AS "restored_from",
    row_number() OVER (PARTITION BY n."id" ORDER BY a."created_at", a."id") AS "nth"
  FROM "notes_docs" n
  JOIN "audit_log" a ON a."entity_type" = 'event' AND a."entity_id" = n."event_id" AND a."changes" -> 'eventNotes' IS NOT NULL
  WHERE n."source" = 'event:' || n."event_id"
), "versions" AS (
  SELECT "note_id", "nth", "at", "by", "before", "after", "restored_from" FROM "saved"
  UNION ALL
  SELECT n."id", 0, e."created_at", e."created_by", NULL, coalesce(s."before", n."content"), NULL
  FROM "notes_docs" n
  JOIN "events" e ON e."id" = n."event_id"
  LEFT JOIN "saved" s ON s."note_id" = n."id" AND s."nth" = 1
  WHERE n."source" = 'event:' || n."event_id" AND (s."note_id" IS NULL OR jsonb_typeof(s."before") = 'object')
)
INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'notes_doc', "note_id",
  CASE WHEN "nth" = min("nth") OVER (PARTITION BY "note_id") THEN 'create' ELSE 'update' END,
  jsonb_build_object('content', jsonb_build_object('before', coalesce("before", 'null'::jsonb), 'after', "after"))
    || CASE WHEN "nth" = min("nth") OVER (PARTITION BY "note_id")
      THEN jsonb_build_object('title', jsonb_build_object('before', NULL, 'after', 'Event notes')) ELSE '{}'::jsonb END
    || CASE WHEN "restored_from" IS NOT NULL
      THEN jsonb_build_object('restoredFrom', jsonb_build_object('before', NULL, 'after', "restored_from")) ELSE '{}'::jsonb END,
  "at", "at", "by", "by"
FROM "versions";--> statement-breakpoint
-- 3. Who wrote the note, and who changed it last and when, from those versions.
WITH "ends" AS (
  SELECT "entity_id",
    (array_agg("created_by" ORDER BY "created_at", "id"))[1] AS "first_by", min("created_at") AS "first_at",
    (array_agg("created_by" ORDER BY "created_at" DESC, "id" DESC))[1] AS "last_by", max("created_at") AS "last_at"
  FROM "audit_log" WHERE "entity_type" = 'notes_doc' GROUP BY "entity_id"
)
UPDATE "notes_docs" n
SET "created_by" = "ends"."first_by", "created_at" = "ends"."first_at", "updated_by" = "ends"."last_by", "updated_at" = "ends"."last_at"
FROM "ends"
WHERE "ends"."entity_id" = n."id" AND n."source" = 'event:' || n."event_id";--> statement-breakpoint
-- 4. Each lead's written notes as its first Company note. A lead's audit rows
--    never held its notes, so it starts with the one version.
INSERT INTO "notes_docs" ("title", "content", "source", "lead_id", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'Lead notes', l."notes", 'lead:' || l."id", l."id", l."created_at", l."updated_at", l."created_by", coalesce(l."updated_by", l."created_by")
FROM "leads" l
WHERE jsonb_path_exists(l."notes", '$.**.text ? (@ like_regex "[^ \t\n]")')
ON CONFLICT ("source") DO NOTHING;--> statement-breakpoint
INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes", "created_at", "updated_at", "created_by", "updated_by")
SELECT 'notes_doc', n."id", 'create',
  jsonb_build_object('title', jsonb_build_object('before', NULL, 'after', n."title"), 'content', jsonb_build_object('before', NULL, 'after', n."content")),
  n."created_at", n."created_at", n."created_by", n."created_by"
FROM "notes_docs" n
WHERE n."source" = 'lead:' || n."lead_id";
