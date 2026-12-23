-- FLOW-1038: Payments is part of the Financials card. The card stays hidden, by
-- an event's own choice or by the Settings default, only where both cards were:
-- hiding one of them alone would now hide the other too.
WITH "hidden_by_default" AS (
  SELECT
    coalesce(bool_or(s."value"->'hiddenEventCards' ? 'payments'), false) AS "payments",
    coalesce(bool_or(s."value"->'hiddenEventCards' ? 'financials'), false) AS "financials"
  FROM "settings" s WHERE s."key" = 'defaults' AND jsonb_typeof(s."value"->'hiddenEventCards') = 'array'
), "wanted" AS (
  SELECT c."event_id",
    coalesce(bool_or(c."shown") FILTER (WHERE c."card_id" = 'payments'), NOT d."payments")
      OR coalesce(bool_or(c."shown") FILTER (WHERE c."card_id" = 'financials'), NOT d."financials") AS "shown",
    NOT (d."payments" AND d."financials") AS "default_shown"
  FROM "event_card_choices" c CROSS JOIN "hidden_by_default" d
  WHERE c."card_id" IN ('payments', 'financials') AND c."archived_at" IS NULL
  GROUP BY c."event_id", d."payments", d."financials"
), "gone" AS (
  DELETE FROM "event_card_choices" c USING "wanted" w
  WHERE c."event_id" = w."event_id" AND c."card_id" = 'financials' AND w."shown" = w."default_shown"
), "kept" AS (
  UPDATE "event_card_choices" c SET "shown" = w."shown" FROM "wanted" w
  WHERE c."event_id" = w."event_id" AND c."card_id" = 'financials' AND w."shown" <> w."default_shown"
)
UPDATE "event_card_choices" c SET "card_id" = 'financials', "shown" = w."shown" FROM "wanted" w
WHERE c."event_id" = w."event_id" AND c."card_id" = 'payments' AND w."shown" <> w."default_shown"
  AND NOT EXISTS (SELECT 1 FROM "event_card_choices" other WHERE other."event_id" = c."event_id" AND other."card_id" = 'financials');--> statement-breakpoint
DELETE FROM "event_card_choices" WHERE "card_id" = 'payments';--> statement-breakpoint
UPDATE "settings" SET "value" = jsonb_set("value", '{hiddenEventCards}',
  ("value"->'hiddenEventCards') - 'payments' - CASE WHEN "value"->'hiddenEventCards' ? 'payments' THEN '' ELSE 'financials' END)
WHERE "key" = 'defaults' AND jsonb_typeof("value"->'hiddenEventCards') = 'array';
