-- FLOW-1015: the built-in Software Engineer role, based on Admin and listed last.
-- Nobody gets it here (scripts/bootstrap-software-engineer.mjs gives it to the
-- first person). A role the Admin made under the same key moves to a key of its
-- own first, so the people in it keep the access they have: users, levels,
-- sidebar settings and approvals follow through their foreign keys, and the
-- lists of roles saved in layouts, notes and help guides are moved here.
UPDATE "ui_layout" SET "layout" = replace("layout"::text, '"software_engineer"', '"software_engineer_' || left(replace(own."id"::text, '-', ''), 8) || '"')::jsonb
FROM "roles" own WHERE own."key" = 'software_engineer' AND NOT own."built_in" AND "layout"::text LIKE '%"software_engineer"%';--> statement-breakpoint
UPDATE "notes_docs" SET "edit_roles" = replace("edit_roles"::text, '"software_engineer"', '"software_engineer_' || left(replace(own."id"::text, '-', ''), 8) || '"')::jsonb
FROM "roles" own WHERE own."key" = 'software_engineer' AND NOT own."built_in" AND "edit_roles"::text LIKE '%"software_engineer"%';--> statement-breakpoint
UPDATE "help_guides" SET "roles" = replace("help_guides"."roles"::text, '"software_engineer"', '"software_engineer_' || left(replace(own."id"::text, '-', ''), 8) || '"')::jsonb
FROM "roles" own WHERE own."key" = 'software_engineer' AND NOT own."built_in" AND "help_guides"."roles"::text LIKE '%"software_engineer"%';--> statement-breakpoint
UPDATE "roles" SET "key" = 'software_engineer_' || left(replace("id"::text, '-', ''), 8), "updated_at" = now()
WHERE "key" = 'software_engineer' AND NOT "built_in";--> statement-breakpoint
INSERT INTO "roles" ("key", "label", "built_in", "based_on", "sort_order")
SELECT 'software_engineer', 'Software Engineer', true, 'admin', coalesce(max("sort_order"), 0) + 1 FROM "roles"
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- It starts with Admin's sidebar and Admin's default calendar view.
INSERT INTO "role_nav_hidden" ("role", "hidden")
SELECT 'software_engineer', "hidden" FROM "role_nav_hidden" WHERE "role" = 'admin' AND "archived_at" IS NULL
ON CONFLICT ("role") DO NOTHING;--> statement-breakpoint
INSERT INTO "calendar_views" ("role", "filter")
SELECT 'software_engineer', "filter" FROM "calendar_views" WHERE "role" = 'admin' AND "archived_at" IS NULL
ON CONFLICT DO NOTHING;
