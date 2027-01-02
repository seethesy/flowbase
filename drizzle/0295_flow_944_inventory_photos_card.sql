-- FLOW-944: Inventory's photos are a card at the top of Inventory, and the Photos
-- tab is gone. The photos keep their gallery, uploader, date and caption: no row
-- of theirs changes. No role's hidden list names the tab any more.
UPDATE "role_nav_hidden"
SET "hidden" = "hidden" - 'inventory.photos'::text, "updated_at" = now()
WHERE "hidden" ? 'inventory.photos';--> statement-breakpoint
-- The tab leaves the saved arrangement of the sidebar (ui_layout "app.navigation"),
-- wherever an Admin put it. A heading of the Admin's own that held nothing else
-- goes too: one needs a tab.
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
      OR tab.value->>'id' <> 'photos'
      OR COALESCE(tab.value->>'from', heading.value->>'id') <> 'inventory'
  ) AS kept
))
WHERE "page_key" = 'app.navigation' AND jsonb_typeof("layout"->'groups') = 'array';--> statement-breakpoint
-- A person who put the gallery on their own Dashboard has Inventory's card there.
UPDATE "dashboard_layouts"
SET "layout" = replace("layout"::text, '"inventory.photos/gallery"', '"inventory.list/photos"')::jsonb, "updated_at" = now()
WHERE strpos("layout"::text, '"inventory.photos/gallery"') > 0;
