ALTER TABLE "task_template_items" ADD COLUMN "assign_to" text DEFAULT 'nobody' NOT NULL;--> statement-breakpoint
ALTER TABLE "task_template_items" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "task_templates" ADD COLUMN "auto_add" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "task_templates" ADD COLUMN "auto_event_types" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "task_template_items" ADD CONSTRAINT "task_template_items_assign_to_check" CHECK ("task_template_items"."assign_to" in ('nobody', 'person', 'salespeople'));--> statement-breakpoint
ALTER TABLE "task_templates" ADD CONSTRAINT "task_templates_auto_add_check" CHECK ("task_templates"."auto_add" in ('off', 'all', 'types'));