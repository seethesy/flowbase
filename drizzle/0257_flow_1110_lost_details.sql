ALTER TABLE "list_values" DROP CONSTRAINT "list_values_list_key_check";--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_category" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_competitor" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_budget_cents" integer;--> statement-breakpoint
ALTER TABLE "list_values" ADD CONSTRAINT "list_values_list_key_check" CHECK ("list_values"."list_key" in ('staff_position', 'event_type', 'service_type', 'food_service_style', 'dress_code', 'lead_source', 'vehicle', 'recipe_category', 'allergen', 'dietary_tag', 'rental_category', 'decor_category', 'kitchen_equipment_category', 'ingredient_category', 'supply_category', 'photo_tag', 'cost_category', 'lost_reason'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_lost_budget_not_negative" CHECK ("leads"."lost_budget_cents" >= 0);