-- FLOW-1011: Appearance starts on Match my device. Light was the only default,
-- so a person on Light may never have chosen it: everyone on Light moves to
-- Match my device once, and picks Light again to keep it. Dark was always a
-- choice and stays.
ALTER TABLE "users" ALTER COLUMN "appearance" SET DEFAULT 'system';--> statement-breakpoint
UPDATE "users" SET "appearance" = 'system' WHERE "appearance" = 'light';
