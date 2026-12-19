CREATE TABLE "usage_daily_totals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"screen" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"error_code" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"people" integer NOT NULL,
	"events" integer NOT NULL,
	"duration_ms" bigint DEFAULT 0 NOT NULL,
	"median_duration_ms" integer,
	"count_total" integer DEFAULT 0 NOT NULL,
	"median_count" integer,
	CONSTRAINT "usage_daily_totals_kind_check" CHECK ("usage_daily_totals"."kind" in ('active', 'click', 'step', 'error', 'repeat'))
);
--> statement-breakpoint
ALTER TABLE "usage_daily_totals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"occurred_at" timestamp with time zone NOT NULL,
	"session_code" text NOT NULL,
	"person_code" text NOT NULL,
	"role" text NOT NULL,
	"screen" text NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"duration_ms" integer,
	"count" integer,
	"record_kind" text,
	"record_code" text,
	"job_code" text,
	"error_code" text,
	CONSTRAINT "usage_events_kind_check" CHECK ("usage_events"."kind" in ('active', 'click', 'step', 'error', 'repeat')),
	CONSTRAINT "usage_events_record_kind_check" CHECK ("usage_events"."record_kind" in ('lead', 'client', 'event', 'proposal', 'beo', 'task'))
);
--> statement-breakpoint
ALTER TABLE "usage_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "settings_key_check";--> statement-breakpoint
CREATE UNIQUE INDEX "usage_daily_totals_key_idx" ON "usage_daily_totals" USING btree ("day","kind","screen","name","error_code","role");--> statement-breakpoint
CREATE INDEX "usage_events_occurred_idx" ON "usage_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "usage_events_job_idx" ON "usage_events" USING btree ("job_code","occurred_at");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_key_check" CHECK ("settings"."key" in ('company', 'defaults', 'socials', 'usage'));