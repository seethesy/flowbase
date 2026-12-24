ALTER TABLE "users" ADD COLUMN "picture_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "show_profile_pictures" boolean DEFAULT true NOT NULL;