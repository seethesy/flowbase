CREATE TABLE "client_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"kind" text NOT NULL,
	"identity" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"proposal_version_id" uuid,
	"to_email" text DEFAULT '' NOT NULL,
	"reply_to" text DEFAULT '' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"template_id" uuid,
	"template_name" text DEFAULT '' NOT NULL,
	"label" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"test_mode" boolean DEFAULT false NOT NULL,
	"provider_message_id" text,
	"provider_event_at" timestamp with time zone,
	"blocks_address" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sending_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"resend_of_id" uuid,
	CONSTRAINT "client_emails_kind_check" CHECK ("client_emails"."kind" in ('inquiry_received', 'proposal_sent')),
	CONSTRAINT "client_emails_status_check" CHECK ("client_emails"."status" in ('queued', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "client_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "settings_key_check";--> statement-breakpoint
CREATE UNIQUE INDEX "client_emails_identity_idx" ON "client_emails" USING btree ("identity");--> statement-breakpoint
CREATE UNIQUE INDEX "client_emails_provider_message_idx" ON "client_emails" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "client_emails_lead_idx" ON "client_emails" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "client_emails_to_idx" ON "client_emails" USING btree (lower("to_email"),"created_at");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_key_check" CHECK ("settings"."key" in ('company', 'defaults', 'socials', 'usage', 'targets', 'automated_emails'));--> statement-breakpoint
-- The starter "Proposal sent" email says the proposal is attached, now that the
-- app sends it with the PDF. Only a row still exactly as seeded changes: a
-- template someone edited keeps its wording.
UPDATE "email_templates" SET "body" = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hi {{client_first_name}},"}]},{"type":"paragraph","content":[{"type":"text","text":"Your proposal for {{event_name}} on {{event_date}} is attached."}]},{"type":"paragraph","content":[{"type":"text","text":"Have a look and let me know about any changes. I''m happy to walk you through it."}]},{"type":"paragraph","content":[{"type":"text","text":"Best,"}]},{"type":"paragraph","content":[{"type":"text","text":"{{your_name}}"},{"type":"hardBreak"},{"type":"text","text":"{{your_email}} · {{your_phone}}"}]}]}'::jsonb
WHERE "seed_key" = 'proposal-sent' AND "name" = 'Proposal sent' AND "subject" = 'Your proposal for {{event_name}}' AND "body" = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hi {{client_first_name}},"}]},{"type":"paragraph","content":[{"type":"text","text":"Your proposal for {{event_name}} on {{event_date}} is ready: {{proposal_link}}"}]},{"type":"paragraph","content":[{"type":"text","text":"Have a look and let me know about any changes. I''m happy to walk you through it."}]},{"type":"paragraph","content":[{"type":"text","text":"Best,"}]},{"type":"paragraph","content":[{"type":"text","text":"{{your_name}}"},{"type":"hardBreak"},{"type":"text","text":"{{your_email}} · {{your_phone}}"}]}]}'::jsonb;
