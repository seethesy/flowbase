-- FLOW-1003: the starter guides name three buttons and cards, which now read
-- New Lead, New Order List and My Availability. A step's text takes the new
-- name only where it still reads exactly as it was seeded, so a guide an Admin
-- rewrote is left alone. Not an edit of the guide: its version and updated_at
-- stay, so an open edit doesn't go stale.
UPDATE "help_guides"
SET "steps" = jsonb_set("steps", '{0,content,content,0,content,0,text}', to_jsonb('Press New Lead and fill in the client, the date and how many guests. Then start the proposal from the lead''s page.'::text))
WHERE "steps" #>> '{0,content,content,0,content,0,text}' = 'Press New lead and fill in the client, the date and how many guests. Then start the proposal from the lead''s page.';--> statement-breakpoint
UPDATE "help_guides"
SET "steps" = jsonb_set("steps", '{0,content,content,0,content,0,text}', to_jsonb('Press New Order List to start one; the reorder tables show what''s low after a count.'::text))
WHERE "steps" #>> '{0,content,content,0,content,0,text}' = 'Press New order list to start one; the reorder tables show what''s low after a count.';--> statement-breakpoint
UPDATE "help_guides"
SET "steps" = jsonb_set("steps", '{0,content,content,0,content,0,text}', to_jsonb('Use My Availability to set your usual week and the days you can''t work.'::text))
WHERE "steps" #>> '{0,content,content,0,content,0,text}' = 'Use My availability to set your usual week and the days you can''t work.';
