CREATE TABLE "proposal_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"proposal_id" uuid NOT NULL,
	"name" text NOT NULL,
	"guest_count" integer,
	"lines" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"applied_version_id" uuid,
	"applied_revision" integer,
	"applied_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "proposal_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "proposal_options_proposal_idx" ON "proposal_options" USING btree ("proposal_id");