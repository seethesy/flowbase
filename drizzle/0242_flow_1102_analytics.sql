ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_area_check";--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_area_check" CHECK ("role_permissions"."area" in ('leads', 'clients', 'proposals', 'events', 'beos', 'production', 'tasks', 'staff_directory', 'staff_pay', 'inventory_bar', 'purchasing', 'vendors', 'recipes_menus', 'documents', 'marketing_photos', 'reports', 'settings_users', 'live_editing', 'contacts', 'costs', 'completed_tasks', 'analytics'));--> statement-breakpoint
-- A saved sidebar arrangement (ui_layout "app.navigation") lists a heading it
-- doesn't name last, after Company settings. Analytics goes before it instead,
-- as in the code's own order; its tabs follow in theirs.
UPDATE "ui_layout" SET "updated_at" = now(), "layout" = jsonb_insert("layout", ARRAY['groups', (
  SELECT ("heading"."position" - 1)::text
  FROM jsonb_array_elements("layout"->'groups') WITH ORDINALITY AS "heading"("value", "position")
  WHERE "heading"."value"->>'id' = 'company-settings'
  ORDER BY "heading"."position" LIMIT 1
)], '{"id": "analytics", "tabs": []}'::jsonb)
WHERE "page_key" = 'app.navigation'
  AND "layout"->'groups' @> '[{"id": "company-settings"}]'::jsonb
  AND NOT "layout"->'groups' @> '[{"id": "analytics"}]'::jsonb;
