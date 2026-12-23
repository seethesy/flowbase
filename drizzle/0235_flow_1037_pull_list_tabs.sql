-- FLOW-1037: the three pull lists are tabs of one Pull List card. A list hidden
-- on an event, by its own choice or by the Settings default, becomes a removed
-- tab with its lines kept.
UPDATE "events" e SET "card_tabs" = e."card_tabs" || hidden."tabs"
FROM (
  SELECT every."id", jsonb_object_agg(card."tab", false) AS "tabs"
  FROM "events" every
  CROSS JOIN (VALUES ('rental-pull-list', 'rental'), ('bar-pull-list', 'bar'), ('misc-pull-list', 'misc')) AS card("card_id", "tab")
  LEFT JOIN "event_card_choices" choice ON choice."event_id" = every."id" AND choice."card_id" = card."card_id" AND choice."archived_at" IS NULL
  WHERE NOT coalesce(choice."shown", NOT EXISTS (
    SELECT 1 FROM "settings" s WHERE s."key" = 'defaults' AND jsonb_typeof(s."value"->'hiddenEventCards') = 'array'
      AND s."value"->'hiddenEventCards' ? card."card_id"))
  GROUP BY every."id"
) hidden
WHERE hidden."id" = e."id";--> statement-breakpoint
DELETE FROM "event_card_choices" WHERE "card_id" IN ('rental-pull-list', 'bar-pull-list', 'misc-pull-list');--> statement-breakpoint
UPDATE "settings" SET "value" = jsonb_set("value", '{hiddenEventCards}', ("value"->'hiddenEventCards') - ARRAY['rental-pull-list', 'bar-pull-list', 'misc-pull-list'])
WHERE "key" = 'defaults' AND jsonb_typeof("value"->'hiddenEventCards') = 'array';--> statement-breakpoint
-- Supplies on a removed Bar or Misc list stop counting against stock. A kit's
-- parts, pulled with their kit, never counted: their source is a proposal line
-- that is a kit, or a kit inside a service (line:<line>:<kit>:<item>).
WITH "gone" AS (
  SELECT l."event_id", p."item_id", sum(p."quantity") AS "quantity"
  FROM "pull_list_lines" p
  JOIN "pull_lists" l ON l."id" = p."pull_list_id"
  JOIN "events" e ON e."id" = l."event_id"
  WHERE p."archived_at" IS NULL AND p."item_id" IS NOT NULL AND p."quantity" IS NOT NULL
    AND p."line_group" <> 'rental' AND e."card_tabs"->>p."line_group" = 'false'
    AND NOT EXISTS (
      SELECT 1 FROM "proposals" pr
      JOIN "proposal_mappings" m ON m."proposal_id" = pr."id" AND m."version_id" = pr."current_version_id"
      CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof(m."data"->'lines') WHEN 'array' THEN m."data"->'lines' ELSE '[]'::jsonb END) line
      LEFT JOIN "inventory_rental_details" kit ON kit."item_id"::text = line->>'catalogId' AND kit."components" <> '[]'::jsonb
      WHERE pr."lead_id" = e."lead_id" AND pr."archived_at" IS NULL
        AND starts_with(p."source_key", 'line:' || (line->>'id') || ':')
        AND (kit."item_id" IS NOT NULL OR position(':' IN substr(p."source_key", length('line:' || (line->>'id') || ':') + 1)) > 0))
  GROUP BY l."event_id", p."item_id"
), "changed" AS (
  UPDATE "event_requirements" r SET
    "quantity" = greatest(r."quantity" - g."quantity", 0),
    "archived_at" = CASE WHEN r."quantity" - g."quantity" <= 0 THEN now() END
  FROM "gone" g
  WHERE g."event_id" = r."event_id" AND g."item_id" = r."item_id" AND r."source" = 'supply' AND r."archived_at" IS NULL
  RETURNING r."item_id"
)
INSERT INTO "jobs" ("type", "payload", "idempotency_key")
SELECT 'allocation.recompute', jsonb_build_object('itemId', i."item_id"), 'allocation.recompute:' || i."item_id" || ':pull-list-tabs'
FROM (SELECT DISTINCT "item_id" FROM "changed") i;
