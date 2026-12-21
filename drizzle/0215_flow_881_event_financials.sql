CREATE TABLE "event_cost_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"event_id" uuid NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "event_cost_lines_amount_not_negative" CHECK ("event_cost_lines"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "event_cost_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_financials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"event_id" uuid NOT NULL,
	"revenue_cents" integer,
	CONSTRAINT "event_financials_event_id_unique" UNIQUE("event_id"),
	CONSTRAINT "event_financials_revenue_not_negative" CHECK ("event_financials"."revenue_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "event_financials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "list_values" DROP CONSTRAINT "list_values_list_key_check";--> statement-breakpoint
ALTER TABLE "event_cost_lines" ADD CONSTRAINT "event_cost_lines_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_financials" ADD CONSTRAINT "event_financials_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_cost_lines_event_idx" ON "event_cost_lines" USING btree ("event_id","created_at");--> statement-breakpoint
ALTER TABLE "list_values" ADD CONSTRAINT "list_values_list_key_check" CHECK ("list_values"."list_key" in ('staff_position', 'event_type', 'service_type', 'food_service_style', 'dress_code', 'lead_source', 'vehicle', 'recipe_category', 'allergen', 'dietary_tag', 'rental_category', 'decor_category', 'kitchen_equipment_category', 'ingredient_category', 'supply_category', 'photo_tag', 'cost_category'));--> statement-breakpoint
-- Cost categories: the same values as defaultListValues in shared/settings.ts.
-- Admin changes them on the Settings screen.
INSERT INTO "list_values" ("list_key", "label", "sort_order") VALUES
	('cost_category', 'Food', 0),
	('cost_category', 'Drinks', 1),
	('cost_category', 'Staff', 2),
	('cost_category', 'Rentals', 3),
	('cost_category', 'Venue', 4),
	('cost_category', 'Travel', 5),
	('cost_category', 'Other', 6);
