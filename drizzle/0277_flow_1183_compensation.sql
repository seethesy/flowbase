CREATE TABLE "event_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"event_id" uuid NOT NULL,
	"user_id" uuid,
	"person_name" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"lines" jsonb,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "event_hours_status_check" CHECK ("event_hours"."status" in ('open', 'confirmed', 'not_worked')),
	CONSTRAINT "event_hours_person_check" CHECK ("event_hours"."user_id" is not null or "event_hours"."person_name" <> '')
);
--> statement-breakpoint
ALTER TABLE "event_hours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "hours_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"user_id" uuid,
	"person_name" text DEFAULT '' NOT NULL,
	"work_date" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"position_id" uuid,
	"position" text NOT NULL,
	"event_id" uuid,
	"status" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"submitted_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"rate_type" text,
	"rate_cents" integer,
	"rate_scope" text,
	"last_change" jsonb,
	"payroll_id" uuid,
	CONSTRAINT "hours_entries_status_check" CHECK ("hours_entries"."status" in ('not_submitted', 'submitted', 'sent_back', 'approved')),
	CONSTRAINT "hours_entries_rate_type_check" CHECK ("hours_entries"."rate_type" in ('hourly', 'per_event', 'salary')),
	CONSTRAINT "hours_entries_rate_scope_check" CHECK ("hours_entries"."rate_scope" in ('own_position', 'own_all', 'company')),
	CONSTRAINT "hours_entries_range_check" CHECK ("hours_entries"."ends_at" > "hours_entries"."starts_at"),
	CONSTRAINT "hours_entries_person_check" CHECK ("hours_entries"."user_id" is not null or "hours_entries"."person_name" <> '')
);
--> statement-breakpoint
ALTER TABLE "hours_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"applies_from" date,
	"first_day" date NOT NULL,
	"due_days" integer NOT NULL,
	"paycheck_days" integer NOT NULL,
	CONSTRAINT "pay_schedules_days_check" CHECK ("pay_schedules"."due_days" between 0 and 7 and "pay_schedules"."paycheck_days" between 0 and 21 and "pay_schedules"."paycheck_days" >= "pay_schedules"."due_days")
);
--> statement-breakpoint
ALTER TABLE "pay_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "paychecks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"payroll_id" uuid NOT NULL,
	"user_id" uuid,
	"staff_name" text NOT NULL,
	"hours" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "paychecks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payrolls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"due_date" date NOT NULL,
	"paycheck_date" date NOT NULL,
	"hours" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone NOT NULL,
	"reopened_by" uuid,
	"reopened_at" timestamp with time zone,
	"reopen_reason" text DEFAULT '' NOT NULL,
	CONSTRAINT "payrolls_range_check" CHECK ("payrolls"."end_date" >= "payrolls"."start_date")
);
--> statement-breakpoint
ALTER TABLE "payrolls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "position_pay" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"position_id" uuid NOT NULL,
	"color" text,
	"approves_hours" boolean DEFAULT false NOT NULL,
	"former_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "position_pay_color_check" CHECK ("position_pay"."color" in ('green', 'purple', 'orange', 'yellow', 'blue', 'teal'))
);
--> statement-breakpoint
ALTER TABLE "position_pay" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "position_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"position_id" uuid NOT NULL,
	"rate_cents" integer NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	CONSTRAINT "position_rates_range_check" CHECK ("position_rates"."effective_to" is null or "position_rates"."effective_to" > "position_rates"."effective_from")
);
--> statement-breakpoint
ALTER TABLE "position_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "staff_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"user_id" uuid,
	"staff_name" text DEFAULT '' NOT NULL,
	"position_id" uuid,
	"unplaced_label" text,
	"pay_type" text NOT NULL,
	"rate_cents" integer,
	"effective_from" date NOT NULL,
	"effective_to" date,
	CONSTRAINT "staff_rates_pay_type_check" CHECK ("staff_rates"."pay_type" in ('hourly', 'per_event', 'salary')),
	CONSTRAINT "staff_rates_range_check" CHECK ("staff_rates"."effective_to" is null or "staff_rates"."effective_to" > "staff_rates"."effective_from"),
	CONSTRAINT "staff_rates_salary_check" CHECK ("staff_rates"."pay_type" <> 'salary' or "staff_rates"."position_id" is null)
);
--> statement-breakpoint
ALTER TABLE "staff_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_type_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "asks_hours" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_pay_exceptions" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_pay_exceptions" ADD COLUMN "pay_date" date;--> statement-breakpoint
ALTER TABLE "staff_pay_exceptions" ADD COLUMN "payroll_id" uuid;--> statement-breakpoint
ALTER TABLE "hours_entries" ADD CONSTRAINT "hours_entries_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "public"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paychecks" ADD CONSTRAINT "paychecks_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "public"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_hours_person_idx" ON "event_hours" USING btree ("event_id",coalesce("user_id"::text, lower("person_name"))) WHERE "event_hours"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "event_hours_user_idx" ON "event_hours" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "event_hours_open_idx" ON "event_hours" USING btree ("status");--> statement-breakpoint
CREATE INDEX "hours_entries_user_idx" ON "hours_entries" USING btree ("user_id","work_date");--> statement-breakpoint
CREATE INDEX "hours_entries_date_idx" ON "hours_entries" USING btree ("work_date");--> statement-breakpoint
CREATE INDEX "hours_entries_event_idx" ON "hours_entries" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "hours_entries_payroll_idx" ON "hours_entries" USING btree ("payroll_id");--> statement-breakpoint
CREATE INDEX "hours_entries_waiting_idx" ON "hours_entries" USING btree ("work_date") WHERE "hours_entries"."status" = 'submitted' and "hours_entries"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "pay_schedules_applies_idx" ON "pay_schedules" USING btree (coalesce("applies_from", '0001-01-01'::date)) WHERE "pay_schedules"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "paychecks_payroll_idx" ON "paychecks" USING btree ("payroll_id");--> statement-breakpoint
CREATE INDEX "paychecks_user_idx" ON "paychecks" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payrolls_start_idx" ON "payrolls" USING btree ("start_date") WHERE "payrolls"."reopened_at" is null and "payrolls"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "position_pay_position_idx" ON "position_pay" USING btree ("position_id");--> statement-breakpoint
CREATE INDEX "position_rates_position_idx" ON "position_rates" USING btree ("position_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "position_rates_open_idx" ON "position_rates" USING btree ("position_id") WHERE "position_rates"."effective_to" is null and "position_rates"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "staff_rates_user_idx" ON "staff_rates" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_rates_open_idx" ON "staff_rates" USING btree (coalesce("user_id"::text, lower("staff_name")),coalesce("position_id"::text, '')) WHERE "staff_rates"."effective_to" is null and "staff_rates"."archived_at" is null and "staff_rates"."unplaced_label" is null;--> statement-breakpoint
CREATE INDEX "staff_pay_exceptions_user_idx" ON "staff_pay_exceptions" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_type_check" CHECK ("notification_preferences"."type" in ('account_email_changed', 'task_assigned', 'task_claimed', 'task_due_soon', 'task_due', 'task_completed', 'lead_assigned', 'inquiry_received', 'proposal_answered', 'staff_assigned', 'staff_unassigned', 'approval_requested', 'approval_decided', 'inventory_conflict', 'production_alert', 'production_urgent', 'offline_reminder', 'addendum_reminder', 'payment_due', 'payment_overdue', 'payment_received', 'collector_failure', 'system_health', 'beo_changed', 'availability_conflict', 'announcement', 'pickup_assigned', 'pickup_ready', 'proposal_approved', 'hours_confirm', 'hours_due', 'hours_waiting', 'hours_changed', 'payroll_approved'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" in ('account_email_changed', 'task_assigned', 'task_claimed', 'task_due_soon', 'task_due', 'task_completed', 'lead_assigned', 'inquiry_received', 'proposal_answered', 'staff_assigned', 'staff_unassigned', 'approval_requested', 'approval_decided', 'inventory_conflict', 'production_alert', 'production_urgent', 'offline_reminder', 'addendum_reminder', 'payment_due', 'payment_overdue', 'payment_received', 'collector_failure', 'system_health', 'beo_changed', 'availability_conflict', 'announcement', 'pickup_assigned', 'pickup_ready', 'proposal_approved', 'hours_confirm', 'hours_due', 'hours_waiting', 'hours_changed', 'payroll_approved'));