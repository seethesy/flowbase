-- FLOW-1036: the Menu card's Food and Drinks tabs. An event's own choice to show
-- or hide the Menu and Drinks cards becomes its choice of tabs; a hidden card's
-- rows are kept.
ALTER TABLE "events" ADD COLUMN "card_tabs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "events" e SET "card_tabs" = e."card_tabs" || choice."tabs"
FROM (
  SELECT c."event_id", jsonb_object_agg(CASE c."card_id" WHEN 'drinks' THEN 'drinks' ELSE 'food' END, c."shown") AS "tabs"
  FROM "event_card_choices" c
  WHERE c."archived_at" IS NULL AND (c."card_id" = 'drinks' OR (c."card_id" = 'kitchen-menu' AND NOT c."shown"))
  GROUP BY c."event_id"
) choice
WHERE choice."event_id" = e."id";--> statement-breakpoint
-- The Menu card itself shows from now on, with the tabs the event has. The
-- choices for cards that left the event page go with it.
DELETE FROM "event_card_choices" WHERE "card_id" IN ('kitchen-menu', 'drinks', 'lead', 'venue', 'client', 'proposal', 'production');--> statement-breakpoint
UPDATE "settings" SET "value" = jsonb_set("value", '{hiddenEventCards}', ("value"->'hiddenEventCards') - ARRAY['drinks', 'lead', 'venue', 'client', 'proposal', 'production'])
WHERE "key" = 'defaults' AND jsonb_typeof("value"->'hiddenEventCards') = 'array';--> statement-breakpoint
-- A removed tab's items stop counting against stock.
WITH "gone" AS (
  UPDATE "event_requirements" r SET "archived_at" = now()
  FROM "events" e
  WHERE e."id" = r."event_id" AND r."archived_at" IS NULL
    AND ((r."source" = 'menu' AND e."card_tabs"->>'food' = 'false') OR (r."source" = 'bar' AND e."card_tabs"->>'drinks' = 'false'))
  RETURNING r."item_id"
)
INSERT INTO "jobs" ("type", "payload", "idempotency_key")
SELECT 'allocation.recompute', jsonb_build_object('itemId', i."item_id"), 'allocation.recompute:' || i."item_id" || ':menu-tabs'
FROM (SELECT DISTINCT "item_id" FROM "gone") i;
