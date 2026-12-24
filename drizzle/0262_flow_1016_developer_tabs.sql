-- FLOW-1016: Connections and App analytics are tabs of Developer, which only a
-- Software Engineer opens. No role's hidden list and no arrangement of the
-- sidebar names Developer's tabs, so their Company settings keys leave both.
-- Their page layouts (settings.connections, settings.analytics, ...) stay as saved.
UPDATE "role_nav_hidden"
SET "hidden" = "hidden" - 'company-settings.connections'::text - 'company-settings.app-analytics'::text, "updated_at" = now()
WHERE "hidden" ?| ARRAY['company-settings.connections', 'company-settings.app-analytics'];--> statement-breakpoint
-- The saved arrangement (ui_layout "app.navigation"), wherever an Admin put the
-- two tabs. A heading of the Admin's own that held nothing else goes too: one
-- needs a tab.
UPDATE "ui_layout" SET "updated_at" = now(), "layout" = jsonb_set("layout", '{groups}', (
  SELECT COALESCE(
    jsonb_agg(jsonb_set(heading.value, '{tabs}', kept.tabs) ORDER BY heading.place)
      FILTER (WHERE NOT (heading.value ? 'custom' AND kept.tabs = '[]'::jsonb AND heading.value->'tabs' <> '[]'::jsonb)),
    '[]'::jsonb)
  FROM jsonb_array_elements("ui_layout"."layout"->'groups') WITH ORDINALITY AS heading(value, place)
  CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_agg(tab.value ORDER BY tab.place), '[]'::jsonb) AS tabs
    FROM jsonb_array_elements(heading.value->'tabs') WITH ORDINALITY AS tab(value, place)
    WHERE tab.value ? 'custom'
      OR tab.value->>'id' NOT IN ('connections', 'app-analytics')
      OR COALESCE(tab.value->>'from', heading.value->>'id') <> 'company-settings'
  ) AS kept
))
WHERE "page_key" = 'app.navigation' AND jsonb_typeof("layout"->'groups') = 'array';
