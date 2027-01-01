CREATE TABLE "photo_markups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"attachment_id" uuid NOT NULL,
	"marks" jsonb NOT NULL,
	CONSTRAINT "photo_markups_attachment_id_unique" UNIQUE("attachment_id")
);
--> statement-breakpoint
ALTER TABLE "photo_markups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "photo_markups" ADD CONSTRAINT "photo_markups_attachment_id_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachments"("id") ON DELETE cascade ON UPDATE no action;