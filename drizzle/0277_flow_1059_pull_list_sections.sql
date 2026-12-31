CREATE TABLE "pull_list_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"pull_list_id" uuid NOT NULL,
	"list" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pull_list_groups_list_check" CHECK ("pull_list_groups"."list" in ('rental', 'bar', 'misc'))
);
--> statement-breakpoint
ALTER TABLE "pull_list_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pull_list_lines" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "pull_list_lines" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_list_groups" ADD CONSTRAINT "pull_list_groups_pull_list_id_pull_lists_id_fk" FOREIGN KEY ("pull_list_id") REFERENCES "public"."pull_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pull_list_groups_name_idx" ON "pull_list_groups" USING btree ("pull_list_id","list",lower("name"));--> statement-breakpoint
ALTER TABLE "pull_list_lines" ADD CONSTRAINT "pull_list_lines_group_id_pull_list_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."pull_list_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pull_list_lines_group_idx" ON "pull_list_lines" USING btree ("group_id");