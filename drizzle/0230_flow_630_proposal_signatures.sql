CREATE TABLE "proposal_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"proposal_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"status" text DEFAULT 'preparing' NOT NULL,
	"envelope_id" text,
	"signer_name" text NOT NULL,
	"signer_email" text NOT NULL,
	"file" jsonb NOT NULL,
	"fields" jsonb NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attachment_id" uuid,
	CONSTRAINT "proposal_signatures_status_check" CHECK ("proposal_signatures"."status" in ('preparing', 'sending', 'failed', 'sent', 'delivered', 'completed', 'declined', 'voided'))
);
--> statement-breakpoint
ALTER TABLE "proposal_signatures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "proposal_signatures_proposal_idx" ON "proposal_signatures" USING btree ("proposal_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_signatures_envelope_idx" ON "proposal_signatures" USING btree ("envelope_id");