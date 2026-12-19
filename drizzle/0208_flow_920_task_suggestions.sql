CREATE TABLE "task_create_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_create_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Task templates no longer add tasks when an event reaches Preparation: the
-- step that did is gone, with its progress rows. Tasks it made stay.
DELETE FROM "event_planning_steps" WHERE "step" = 'production_tasks';--> statement-breakpoint
ALTER TABLE "event_planning_steps" DROP CONSTRAINT "event_planning_steps_step_check";--> statement-breakpoint
ALTER TABLE "event_planning_steps" ADD CONSTRAINT "event_planning_steps_step_check" CHECK ("event_planning_steps"."step" in ('holds', 'pull_list', 'requirements', 'kitchen_menu', 'beo_draft', 'calendar'));