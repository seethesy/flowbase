CREATE TABLE "square_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"invoice_id" uuid NOT NULL,
	"square_invoice_id" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"canceled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "square_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "square_customer_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "square_invoice_url" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "square_sends" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "gmail_message_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "sending_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "square_invoices_square_id_idx" ON "square_invoices" USING btree ("square_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "square_invoices_open_idx" ON "square_invoices" USING btree ("invoice_id") WHERE "square_invoices"."canceled_at" is null;--> statement-breakpoint
CREATE INDEX "square_invoices_invoice_idx" ON "square_invoices" USING btree ("invoice_id");