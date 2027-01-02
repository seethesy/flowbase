CREATE TABLE "kitchen_beo_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"event_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	CONSTRAINT "kitchen_beo_edits_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
ALTER TABLE "kitchen_beo_edits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "kitchen_beo_edits" ADD CONSTRAINT "kitchen_beo_edits_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;