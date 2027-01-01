-- FLOW-1095: Company settings has four tabs. Lists, Events, Inventory and
-- Compensation are pages of Setup, Templates is a page of Company, and Imports and
-- Navigation are tabs of Developer, which no role's hidden list and no
-- arrangement of the sidebar names. Page layouts stay as saved.
--
-- A tab that holds several pages is hidden from a role when every page of it the
-- role can open was hidden from it, so nobody loses a page they had.
UPDATE "role_nav_hidden" AS "role" SET "updated_at" = now(), "hidden" =
  ("role"."hidden" - ARRAY['company-settings.company', 'company-settings.templates', 'company-settings.lists', 'company-settings.events',
    'company-settings.inventory', 'company-settings.compensation', 'company-settings.imports', 'company-settings.navigation'])
  || CASE WHEN "role"."hidden" ? 'company-settings.templates' AND ("role"."hidden" ? 'company-settings.company' OR NOT "can"."manage")
    THEN '["company-settings.company"]'::jsonb ELSE '[]'::jsonb END
  || CASE WHEN "role"."hidden" ?| ARRAY['company-settings.lists', 'company-settings.events', 'company-settings.inventory', 'company-settings.compensation']
      AND ("role"."hidden" ?& ARRAY['company-settings.lists', 'company-settings.events', 'company-settings.inventory'] OR NOT "can"."manage")
      AND ("role"."hidden" ? 'company-settings.compensation' OR NOT "can"."pay")
    THEN '["company-settings.setup"]'::jsonb ELSE '[]'::jsonb END
FROM (
  SELECT "each"."role",
    "each"."role" IN ('admin', 'software_engineer') OR EXISTS (SELECT 1 FROM "role_permissions" "level"
      WHERE "level"."role" = "each"."role" AND "level"."area" = 'settings_users' AND "level"."level" = 'write' AND "level"."archived_at" IS NULL) AS "manage",
    "each"."role" IN ('admin', 'software_engineer') OR EXISTS (SELECT 1 FROM "role_permissions" "level"
      WHERE "level"."role" = "each"."role" AND "level"."area" = 'staff_pay' AND "level"."level" <> 'none' AND "level"."archived_at" IS NULL) AS "pay"
  FROM "role_nav_hidden" "each"
) AS "can"
WHERE "can"."role" = "role"."role"
  AND "role"."hidden" ?| ARRAY['company-settings.company', 'company-settings.templates', 'company-settings.lists', 'company-settings.events',
    'company-settings.inventory', 'company-settings.compensation', 'company-settings.imports', 'company-settings.navigation'];--> statement-breakpoint
-- The saved arrangement (ui_layout "app.navigation"), wherever the tabs were put:
-- Lists becomes Setup in its place, and the other moved tabs leave. Setup and
-- Company are removed for everyone only when all their pages were. A custom heading
-- that held nothing else goes too: one needs a tab.
UPDATE "ui_layout" SET "updated_at" = now(), "layout" = jsonb_set("layout", '{groups}', (
  WITH "headings" AS (
    SELECT "heading"."value", "heading"."place"
    FROM jsonb_array_elements("ui_layout"."layout"->'groups') WITH ORDINALITY AS "heading"("value", "place")
  ), "tabs" AS (
    SELECT "headings"."place" AS "heading_place", "tab"."place", "tab"."value", "tab"."value"->>'id' AS "id",
      NOT "tab"."value" ? 'custom' AND COALESCE("tab"."value"->>'from', "headings"."value"->>'id') = 'company-settings' AS "ours"
    FROM "headings" CROSS JOIN LATERAL jsonb_array_elements("headings"."value"->'tabs') WITH ORDINALITY AS "tab"("value", "place")
  ), "gone" AS (
    SELECT COALESCE(array_agg("tabs"."id"), ARRAY[]::text[]) AS "ids" FROM "tabs" WHERE "tabs"."ours" AND "tabs"."value" ? 'removed'
  ), "kept" AS (
    SELECT "tabs"."heading_place", "tabs"."place", CASE
      WHEN "tabs"."ours" AND "tabs"."id" = 'lists' THEN
        (CASE WHEN "gone"."ids" @> ARRAY['lists', 'events', 'inventory', 'compensation'] THEN "tabs"."value" ELSE "tabs"."value" - 'removed' END) || '{"id": "setup"}'::jsonb
      WHEN "tabs"."ours" AND "tabs"."id" = 'company' AND NOT "gone"."ids" @> ARRAY['company', 'templates'] THEN "tabs"."value" - 'removed'
      ELSE "tabs"."value" END AS "value"
    FROM "tabs" CROSS JOIN "gone"
    WHERE NOT ("tabs"."ours" AND "tabs"."id" IN ('events', 'inventory', 'compensation', 'templates', 'imports', 'navigation'))
  ), "filled" AS (
    SELECT "headings"."place", "headings"."value",
      COALESCE((SELECT jsonb_agg("kept"."value" ORDER BY "kept"."place") FROM "kept" WHERE "kept"."heading_place" = "headings"."place"), '[]'::jsonb) AS "tabs"
    FROM "headings"
  )
  SELECT COALESCE(
    jsonb_agg(jsonb_set("filled"."value", '{tabs}', "filled"."tabs") ORDER BY "filled"."place")
      FILTER (WHERE NOT ("filled"."value" ? 'custom' AND "filled"."tabs" = '[]'::jsonb AND "filled"."value"->'tabs' <> '[]'::jsonb)),
    '[]'::jsonb)
  FROM "filled"
))
WHERE "page_key" = 'app.navigation' AND jsonb_typeof("layout"->'groups') = 'array';--> statement-breakpoint
-- A help guide about a page that moved opens it where it is now.
UPDATE "help_guides" SET "path" = "moved"."link_to", "updated_at" = now()
FROM (VALUES
  ('/company-settings/analytics', '/developer/analytics'),
  ('/company-settings/compensation', '/company-settings/setup?tab=compensation'),
  ('/company-settings/connections', '/developer/connections'),
  ('/company-settings/events', '/company-settings/setup?tab=events'),
  ('/company-settings/imports', '/developer/imports'),
  ('/company-settings/inventory', '/company-settings/setup?tab=inventory'),
  ('/company-settings/lists', '/company-settings/setup?tab=lists'),
  ('/company-settings/navigation', '/developer/navigation'),
  ('/company-settings/templates', '/company-settings/company?tab=templates')
) AS "moved"("link_from", "link_to")
WHERE "help_guides"."path" = "moved"."link_from";
