ALTER TABLE "events" ADD COLUMN "guest_allergies" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "guest_dietary" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "restrictions_detail" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "no_restrictions_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "no_restrictions_by" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "restrictions_saved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_no_restrictions_check" CHECK ("events"."no_restrictions_at" is null or ("events"."guest_allergies" = '[]'::jsonb and "events"."guest_dietary" = '[]'::jsonb));