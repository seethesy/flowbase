ALTER TABLE "document_templates" ADD COLUMN "event_type_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "beos" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "beos" ADD CONSTRAINT "beos_template_id_document_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."document_templates"("id") ON DELETE no action ON UPDATE no action;