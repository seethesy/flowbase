ALTER TABLE "jobs" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system_health" ADD COLUMN "failing_since" timestamp with time zone;