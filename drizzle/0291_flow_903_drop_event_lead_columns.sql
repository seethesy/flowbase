ALTER TABLE "events" DROP CONSTRAINT "events_channel_check";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_merged_into_event_id_events_id_fk";
--> statement-breakpoint
DROP INDEX "events_received_at_idx";--> statement-breakpoint
DROP INDEX "events_source_idx";--> statement-breakpoint
DROP INDEX "events_contact_email_lower_idx";--> statement-breakpoint
DROP INDEX "events_contact_phone_idx";--> statement-breakpoint
DROP INDEX "events_contact_name_trgm_idx";--> statement-breakpoint
ALTER TABLE "attachments" DROP COLUMN "approved_for_marketing";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "received_at";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "channel";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "source";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "source_lead_id";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "source_lead_url";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "purchased";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "contact_name";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "contact_email";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "contact_phone";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "contact_phone_digits";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "notes";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "budget";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "budget_cents";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "message";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "raw_payload";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "first_responded_at";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "merged_into_event_id";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "merged_at";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "merged_by";