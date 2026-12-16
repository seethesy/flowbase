-- FLOW-873: Internal becomes the Event types list's built-in value, and an
-- event is internal exactly when its type is Internal (shared/core-records.ts,
-- isInternalEventType). Safe to run twice: every step skips rows already moved.
--
-- 1. The built-in value. An active "Internal" (any case) becomes it, spelled
--    Internal; otherwise it is added (defaultListValues in shared/settings.ts).
--    The app lists it last whatever its sort order.
UPDATE "list_values"
SET "label" = 'Internal', "updated_at" = now()
WHERE "list_key" = 'event_type' AND lower("label") = 'internal' AND "archived_at" IS NULL AND "label" <> 'Internal';

INSERT INTO "list_values" ("list_key", "label", "sort_order")
SELECT v."list_key", v."label",
  greatest(v."sort_order", (SELECT coalesce(max("sort_order") + 1, 0) FROM "list_values" WHERE "list_key" = 'event_type'))
FROM (VALUES ('event_type', 'Internal', 3)) AS v("list_key", "label", "sort_order")
WHERE NOT EXISTS (
  SELECT 1 FROM "list_values"
  WHERE "list_key" = 'event_type' AND lower("label") = 'internal' AND "archived_at" IS NULL
);

-- 2. Every internal event takes the Internal type. One History entry each, by
--    the system, keeps the old type ("Event type: Wedding → Internal").
WITH "moved" AS (
  SELECT "id", "event_type" AS "before" FROM "events"
  WHERE "internal" = true AND "event_type" <> 'Internal'
), "audited" AS (
  INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes")
  SELECT 'event', "id", 'update', jsonb_build_object('eventType', jsonb_build_object('before', "before", 'after', 'Internal'))
  FROM "moved"
)
UPDATE "events" SET "event_type" = 'Internal', "updated_at" = now()
FROM "moved"
WHERE "events"."id" = "moved"."id";

-- 3. A client event already typed Internal has its type cleared, so the move
--    makes no client event internal and archives none of its sales records.
WITH "cleared" AS (
  SELECT "id", "event_type" AS "before" FROM "events"
  WHERE "internal" = false AND lower(trim("event_type")) = 'internal'
), "audited" AS (
  INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "changes")
  SELECT 'event', "id", 'update', jsonb_build_object('eventType', jsonb_build_object('before', "before", 'after', ''))
  FROM "cleared"
)
UPDATE "events" SET "event_type" = '', "updated_at" = now()
FROM "cleared"
WHERE "events"."id" = "cleared"."id";
