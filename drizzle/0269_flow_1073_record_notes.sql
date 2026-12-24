ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_place_check";--> statement-breakpoint
ALTER TABLE "notes_docs" DROP CONSTRAINT "notes_docs_pinned_check";--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "influencer_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_docs" ADD COLUMN "tab" text;--> statement-breakpoint
CREATE INDEX "notes_docs_task_idx" ON "notes_docs" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "notes_docs_influencer_idx" ON "notes_docs" USING btree ("influencer_id");--> statement-breakpoint
CREATE INDEX "notes_docs_client_idx" ON "notes_docs" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "notes_docs_vendor_idx" ON "notes_docs" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "notes_docs_item_idx" ON "notes_docs" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "notes_docs_tab_idx" ON "notes_docs" USING btree ("tab");--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_tab_check" CHECK ("notes_docs"."tab" in ('marketing.overview', 'marketing.socials', 'marketing.influencers', 'marketing.content', 'marketing.partners', 'marketing.events', 'marketing.orders', 'marketing.seo', 'marketing.website', 'marketing.analytics'));--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_place_check" CHECK (case when "notes_docs"."space" = 'personal'
      then "notes_docs"."owner_id" is not null and num_nonnulls("notes_docs"."page", "notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id", "notes_docs"."task_id", "notes_docs"."influencer_id", "notes_docs"."client_id", "notes_docs"."vendor_id", "notes_docs"."item_id", "notes_docs"."tab") = 1
      else "notes_docs"."owner_id" is null and "notes_docs"."page" is null and num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id", "notes_docs"."task_id", "notes_docs"."influencer_id", "notes_docs"."client_id", "notes_docs"."vendor_id", "notes_docs"."item_id", "notes_docs"."tab") <= 1 end);--> statement-breakpoint
ALTER TABLE "notes_docs" ADD CONSTRAINT "notes_docs_pinned_check" CHECK (not "notes_docs"."pinned" or num_nonnulls("notes_docs"."event_id", "notes_docs"."lead_id", "notes_docs"."proposal_id", "notes_docs"."staff_id", "notes_docs"."task_id", "notes_docs"."influencer_id", "notes_docs"."client_id", "notes_docs"."vendor_id", "notes_docs"."item_id", "notes_docs"."tab") = 0);