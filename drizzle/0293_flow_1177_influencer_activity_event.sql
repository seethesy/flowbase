ALTER TABLE "influencer_activity" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "influencer_activity" ADD CONSTRAINT "influencer_activity_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "influencer_activity_event_idx" ON "influencer_activity" USING btree ("event_id");--> statement-breakpoint
-- The event of each entry about a tag: that of the tag saved with it, for the same
-- influencer, at the same moment and by the same person, also of a tag removed since.
UPDATE "influencer_activity" SET "event_id" = "event_influencers"."event_id"
FROM "event_influencers"
WHERE "influencer_activity"."kind" = 'event'
  AND "event_influencers"."influencer_id" = "influencer_activity"."influencer_id"
  AND "event_influencers"."created_at" = "influencer_activity"."created_at"
  AND "event_influencers"."created_by" IS NOT DISTINCT FROM "influencer_activity"."created_by";
--> statement-breakpoint
-- The event's name is read from the event, never from the entry's text.
UPDATE "influencer_activity" SET "summary" = 'Tagged on an event' WHERE "kind" = 'event';
