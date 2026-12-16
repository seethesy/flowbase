-- FLOW-875: a template's single Event type match becomes "These event types"
-- with that one type. A template matched only by a Service offering or a
-- Proposal line type adds itself to every client event that has it, so it
-- becomes "All events" with that condition kept. A template with no match
-- stays Off. Safe to run twice: only templates still Off are moved.
UPDATE "task_templates"
SET "auto_add" = 'types', "auto_event_types" = jsonb_build_array(trim("match_event_type")), "updated_at" = now()
WHERE "auto_add" = 'off' AND trim(coalesce("match_event_type", '')) <> '';
--> statement-breakpoint
UPDATE "task_templates"
SET "auto_add" = 'all', "updated_at" = now()
WHERE "auto_add" = 'off' AND trim(coalesce("match_event_type", '')) = ''
  AND ("match_catalog_id" IS NOT NULL OR "match_line_kind" IS NOT NULL);
