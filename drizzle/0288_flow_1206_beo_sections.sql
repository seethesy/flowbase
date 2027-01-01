ALTER TABLE "beos" DROP CONSTRAINT "beos_run_of_show_mode_check";--> statement-breakpoint
ALTER TABLE "beo_run_of_show" ALTER COLUMN "time" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "beos" ALTER COLUMN "run_of_show_mode" SET DEFAULT 'off';--> statement-breakpoint
ALTER TABLE "beos" ADD COLUMN "rental_division" jsonb;--> statement-breakpoint
ALTER TABLE "beos" ADD CONSTRAINT "beos_run_of_show_mode_check" CHECK ("beos"."run_of_show_mode" in ('on', 'off'));