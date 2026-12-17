-- FLOW-927: the lead or event each person pinned to the action bar, one row per person.
CREATE TABLE "action_bar_pins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"lead_id" uuid,
	"event_id" uuid,
	CONSTRAINT "action_bar_pins_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "action_bar_pins_one_record_check" CHECK (("action_bar_pins"."lead_id" is null) <> ("action_bar_pins"."event_id" is null))
);
--> statement-breakpoint
ALTER TABLE "action_bar_pins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "action_bar_pins" ADD CONSTRAINT "action_bar_pins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;