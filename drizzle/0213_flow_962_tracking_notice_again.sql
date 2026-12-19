-- Custom SQL migration file, put your code below! --
-- FLOW-962: the time tracking notice now also says that the app counts
-- clicks, steps and errors, shows people as numbered codes and never collects
-- what they type, their notes or audio. Everyone who dismissed the earlier
-- notice sees the new one once: their dismissal is cleared. updated_at is left
-- alone so no staff edit goes stale.
UPDATE "users" SET "tracking_notice_seen_at" = NULL WHERE "tracking_notice_seen_at" IS NOT NULL;
