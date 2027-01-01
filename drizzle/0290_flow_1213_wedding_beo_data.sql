-- A published Wedding BEO for a workspace that has templates (a new one gets it with the
-- base templates): its own default BEO template with the wedding's program over the Pull
-- List and the Rental Division List under it. Made from the live version, or from the
-- draft while only the draft is in color. New BEOs of the Wedding event type start from
-- it; without that type it is a template like any other. A BEO that exists keeps its own.
WITH "standard" AS (
  SELECT CASE WHEN "live"."content"->'style' ? 'colors' OR NOT COALESCE("document_templates"."draft"->'style' ? 'colors', false)
    THEN COALESCE("live"."content", "document_templates"."draft") ELSE "document_templates"."draft" END AS "content"
  FROM "document_templates" LEFT JOIN "document_template_versions" AS "live" ON "live"."id" = "document_templates"."live_version_id"
  WHERE "document_templates"."document_type" = 'beo' AND "document_templates"."is_default" AND "document_templates"."archived_at" IS NULL
), "block" AS (
  SELECT "one"."block", "one"."at" FROM "standard", jsonb_array_elements("standard"."content"->'blocks') WITH ORDINALITY AS "one"("block", "at")
  WHERE NOT ("one"."block"->>'kind' = 'event' AND "one"."block"->>'part' IN ('run_of_show', 'rental_division'))
), "pull" AS (
  -- Without a Pull List of its own the two go at the end.
  SELECT COALESCE((SELECT min("at") FROM "block" WHERE "block"->>'kind' = 'event' AND "block"->>'part' = 'pull_lists'), (SELECT max("at") + 1 FROM "block")) AS "at",
    (SELECT "block"->>'id' FROM "block" WHERE "block"->>'kind' = 'event' AND "block"->>'part' = 'pull_lists' ORDER BY "at" LIMIT 1) AS "id"
), "every" AS (
  SELECT "block"."block", "block"."at", 1 AS "beside" FROM "block"
  UNION ALL SELECT '{"id": "run-of-show", "kind": "event", "part": "run_of_show", "heading": "Run of the Show", "rows": [{"id": "line-1", "cue": "Guests Seated"}, {"id": "line-2", "cue": "Processional"}, {"id": "line-3", "cue": "Ceremony"}, {"id": "line-4", "cue": "Photos of the Couple"}, {"id": "line-5", "cue": "Cocktail Hour"}, {"id": "line-6", "cue": "Grand Entrance"}, {"id": "line-7", "cue": "First Dance"}, {"id": "line-8", "cue": "Toasts"}, {"id": "line-9", "cue": "Dinner Served"}, {"id": "line-10", "cue": "Parent Dances"}, {"id": "line-11", "cue": "Cake Cutting"}, {"id": "line-12", "cue": "Open Dancing"}, {"id": "line-13", "cue": "Last Song"}, {"id": "line-14", "cue": "Send-Off"}]}'::jsonb, "pull"."at", 0 FROM "pull"
  UNION ALL SELECT '{"id": "rental-division", "kind": "event", "part": "rental_division", "heading": "Rental Division List"}'::jsonb, "pull"."at", 2 FROM "pull"
), "blocks" AS (
  SELECT jsonb_set("standard"."content", '{blocks}', (SELECT jsonb_agg("every"."block" ORDER BY "every"."at", "every"."beside") FROM "every")) AS "content"
  FROM "standard"
), "wedding" AS (
  -- The page the Pull List started is started by the program.
  SELECT CASE WHEN COALESCE("blocks"."content"->'layout'->'sections'->"pull"."id"->>'newPage', 'off') = 'off' THEN "blocks"."content"
    ELSE jsonb_set(jsonb_set("blocks"."content", '{layout,sections,run-of-show}', jsonb_build_object('newPage', "blocks"."content"->'layout'->'sections'->"pull"."id"->'newPage')),
      ARRAY['layout', 'sections', "pull"."id", 'newPage'], '"off"') END AS "content"
  FROM "blocks", "pull"
), "template" AS (
  INSERT INTO "document_templates" ("name", "document_type", "is_default", "draft", "event_type_ids")
  SELECT 'Wedding BEO', 'beo', false, "wedding"."content",
    ARRAY(SELECT "id" FROM "list_values" WHERE "list_key" = 'event_type' AND "archived_at" IS NULL AND lower(btrim("label")) = 'wedding')
  FROM "wedding"
  RETURNING "id", "draft"
)
INSERT INTO "document_template_versions" ("template_id", "number", "content") SELECT "template"."id", 1, "template"."draft" FROM "template";--> statement-breakpoint
UPDATE "document_templates" SET "live_version_id" = "document_template_versions"."id" FROM "document_template_versions"
WHERE "document_template_versions"."template_id" = "document_templates"."id" AND "document_templates"."document_type" = 'beo' AND "document_templates"."name" = 'Wedding BEO'
  AND "document_templates"."live_version_id" IS NULL AND NOT "document_templates"."is_default" AND "document_templates"."created_by" IS NULL;
