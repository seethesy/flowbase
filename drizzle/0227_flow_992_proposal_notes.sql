ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_place_check";--> statement-breakpoint
ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_pinned_check";--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
CREATE INDEX "notes_docs_proposal_idx" ON "notes_docs" USING btree ("proposal_id");--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_place_check" CHECK (case when "notes_docs"."space" = 'personal'
      then "notes_docs"."owner_id" is not null and num_nonnulls("notes_docs"."page", "notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id") = 1
      else "notes_docs"."owner_id" is null and "notes_docs"."page" is null and num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id") <= 1 end);--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_pinned_check" CHECK (not "notes_docs"."pinned" or num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id") = 0);