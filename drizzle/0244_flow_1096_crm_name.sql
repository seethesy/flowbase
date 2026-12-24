ALTER TABLE "google_calendar_connections" ADD COLUMN "calendar_name" text;--> statement-breakpoint
-- The CRM's own name. A database in use, one that has a user when this runs, keeps
-- the name its people know, "Ace CRM". A new database has no user yet, so nothing is
-- written and it starts with the code's default, "Flowbase". Where the company was
-- never saved, its row is made from what the screens already show.
UPDATE "settings" SET "value" = jsonb_set("value", '{crmName}', '"Ace CRM"'::jsonb)
WHERE "key" = 'company' AND jsonb_typeof("value") = 'object' AND NOT ("value" ? 'crmName') AND EXISTS (SELECT 1 FROM "users");
--> statement-breakpoint
INSERT INTO "settings" ("key", "value")
SELECT 'company', '{"name": "Flowbase Catering & Events", "crmName": "Ace CRM", "website": "www.example.com", "salesContact": "Sales · sales@example.com · (555) 010-0100"}'::jsonb
WHERE EXISTS (SELECT 1 FROM "users")
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
-- Wording an Admin saved with the name written out names the CRM instead, so it
-- follows the setting like the built-in wording. Addresses (flowbase.example.com,
-- user@flowbase) and longer words are left alone.
UPDATE "ui_copy" SET "text" = regexp_replace("text", '(?<![[:alnum:]_.@/-])(flowbase|ace crm)(?![[:alnum:]_@/-]|\.[[:alnum:]])', '{crmName}', 'gi')
WHERE "text" ~* '(?<![[:alnum:]_.@/-])(flowbase|ace crm)(?![[:alnum:]_@/-]|\.[[:alnum:]])';
