-- The Run of the Show becomes a section a BEO has or doesn't have. Until now it was
-- on by itself from a number of guests (Company Settings, 150 when nobody set it), or
-- by hand. A BEO that shows it keeps it; the others stay without it, and the lines
-- typed on any of them are kept. A BEO that began as a structured proposal's never
-- showed it, whatever its switch said.
WITH "rule" AS (
  SELECT COALESCE((SELECT ("value"->>'runOfShowGuestThreshold')::int FROM "settings" WHERE "key" = 'defaults'), 150) AS "guests"
), "shown" AS (
  SELECT "beos"."id",
    (("beos"."document"->'beo') IS NULL OR jsonb_typeof("beos"."document"->'beo') = 'null' OR COALESCE(("beos"."document"->'beo'->>'fromEvent')::boolean, false))
    AND ("beos"."run_of_show_mode" = 'on' OR ("beos"."run_of_show_mode" = 'auto' AND COALESCE("events"."guest_count" >= "rule"."guests", false))) AS "on"
  FROM "beos" INNER JOIN "events" ON "events"."id" = "beos"."event_id" CROSS JOIN "rule"
)
UPDATE "beos" SET
  "run_of_show_mode" = CASE WHEN "shown"."on" THEN 'on' ELSE 'off' END,
  -- One that isn't shown has nothing to compare, so no change is logged for it.
  "snapshot" = CASE WHEN "shown"."on" OR NOT "beos"."snapshot" ? 'run_of_show' THEN "beos"."snapshot" ELSE "beos"."snapshot" || '{"run_of_show": ""}'::jsonb END
FROM "shown" WHERE "shown"."id" = "beos"."id";--> statement-breakpoint
UPDATE "settings" SET "value" = "value" - 'runOfShowGuestThreshold' WHERE "key" = 'defaults' AND "value" ? 'runOfShowGuestThreshold';--> statement-breakpoint
-- A template's Run of the Show block now means that new BEOs start with it. It said
-- only where the section went, so no template keeps it: an Admin adds it where it is
-- wanted. A published version never changes; a live one gets a next version without it,
-- and the BEOs made with the old one keep that.
UPDATE "document_templates" SET
  "draft" = jsonb_set("draft", '{blocks}', (
    SELECT jsonb_agg("one"."block" ORDER BY "one"."at") FROM jsonb_array_elements("draft"->'blocks') WITH ORDINALITY AS "one"("block", "at")
    WHERE NOT "one"."block" @> '{"kind": "event", "part": "run_of_show"}'
  )),
  "updated_at" = now()
WHERE "document_type" = 'beo' AND "draft"->'blocks' @> '[{"kind": "event", "part": "run_of_show"}]' AND jsonb_array_length("draft"->'blocks') > 1;--> statement-breakpoint
WITH "live" AS (
  SELECT "document_templates"."id", "document_template_versions"."content",
    (SELECT max("every"."number") + 1 FROM "document_template_versions" AS "every" WHERE "every"."template_id" = "document_templates"."id") AS "number"
  FROM "document_templates" INNER JOIN "document_template_versions" ON "document_template_versions"."id" = "document_templates"."live_version_id"
  WHERE "document_templates"."document_type" = 'beo' AND "document_template_versions"."content"->'blocks' @> '[{"kind": "event", "part": "run_of_show"}]'
    AND jsonb_array_length("document_template_versions"."content"->'blocks') > 1
), "made" AS (
  INSERT INTO "document_template_versions" ("template_id", "number", "content")
  SELECT "live"."id", "live"."number", jsonb_set("live"."content", '{blocks}', (
    SELECT jsonb_agg("one"."block" ORDER BY "one"."at") FROM jsonb_array_elements("live"."content"->'blocks') WITH ORDINALITY AS "one"("block", "at")
    WHERE NOT "one"."block" @> '{"kind": "event", "part": "run_of_show"}'
  )) FROM "live"
  RETURNING "id", "template_id"
)
UPDATE "document_templates" SET "live_version_id" = "made"."id", "updated_at" = now() FROM "made" WHERE "made"."template_id" = "document_templates"."id";
