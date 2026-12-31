-- FLOW-1191: Payroll left Staffing for Compensation, a heading of its own.
-- A saved arrangement of the sidebar (ui_layout "app.navigation") gets the heading
-- right after Staffing. Payroll goes with it as it was saved (its icon, or that
-- an Admin removed it for everyone). One an Admin put under another heading stays
-- there and belongs to Compensation now.
UPDATE "ui_layout" SET "updated_at" = now(), "layout" = jsonb_set("layout", '{groups}', (
  WITH "tabs" AS (
    SELECT "heading"."place" AS "heading_place", "heading"."value"->>'id' AS "heading_id", "tab"."place", "tab"."value",
      NOT "tab"."value" ? 'custom' AND "tab"."value"->>'id' = 'payroll' AND COALESCE("tab"."value"->>'from', "heading"."value"->>'id') = 'staffing' AS "is_payroll"
    FROM jsonb_array_elements("ui_layout"."layout"->'groups') WITH ORDINALITY AS "heading"("value", "place")
    CROSS JOIN LATERAL jsonb_array_elements("heading"."value"->'tabs') WITH ORDINALITY AS "tab"("value", "place")
  ), "headings" AS (
    SELECT "heading"."place", 0 AS "after", jsonb_set("heading"."value", '{tabs}', COALESCE((
      SELECT jsonb_agg(CASE WHEN "tabs"."is_payroll" THEN "tabs"."value" || '{"from": "compensation"}'::jsonb ELSE "tabs"."value" END ORDER BY "tabs"."place")
      FROM "tabs" WHERE "tabs"."heading_place" = "heading"."place" AND NOT ("tabs"."is_payroll" AND "tabs"."heading_id" = 'staffing')
    ), '[]'::jsonb)) AS "value"
    FROM jsonb_array_elements("ui_layout"."layout"->'groups') WITH ORDINALITY AS "heading"("value", "place")
    UNION ALL
    SELECT "heading"."place", 1, jsonb_build_object('id', 'compensation', 'tabs', '[{"id": "hours"}, {"id": "earnings"}, {"id": "staff-hours"}]'::jsonb || COALESCE((
      SELECT jsonb_agg("tabs"."value" - 'from') FROM "tabs" WHERE "tabs"."is_payroll" AND "tabs"."heading_id" = 'staffing'
    ), '[]'::jsonb))
    FROM jsonb_array_elements("ui_layout"."layout"->'groups') WITH ORDINALITY AS "heading"("value", "place")
    WHERE "heading"."value"->>'id' = 'staffing'
  )
  SELECT jsonb_agg("headings"."value" ORDER BY "headings"."place", "headings"."after") FROM "headings"
))
WHERE "page_key" = 'app.navigation'
  AND "layout"->'groups' @> '[{"id": "staffing"}]'::jsonb
  AND NOT "layout"->'groups' @> '[{"id": "compensation"}]'::jsonb;--> statement-breakpoint
-- A role Payroll was hidden from still doesn't see it.
UPDATE "role_nav_hidden"
SET "hidden" = ("hidden" - 'staffing.payroll'::text) || '["compensation.payroll"]'::jsonb, "updated_at" = now()
WHERE "hidden" ? 'staffing.payroll';--> statement-breakpoint
-- A help guide about Payroll opens it where it is now.
UPDATE "help_guides" SET "path" = '/compensation/payroll' WHERE "path" = '/staffing/payroll';--> statement-breakpoint
UPDATE "help_guides"
SET "steps" = replace("steps"::text, '"path": "/staffing/payroll"', '"path": "/compensation/payroll"')::jsonb
WHERE strpos("steps"::text, '"path": "/staffing/payroll"') > 0;
