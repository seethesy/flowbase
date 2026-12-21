ALTER TABLE "recipes" ADD COLUMN "kind" text DEFAULT 'recipe' NOT NULL;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "stock_item_id" uuid;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "cost_each_cents" integer;--> statement-breakpoint
CREATE INDEX "recipes_stock_item_idx" ON "recipes" USING btree ("stock_item_id");--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_kind_check" CHECK ("recipes"."kind" in ('recipe', 'menu_item'));--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_cost_each_check" CHECK ("recipes"."cost_each_cents" >= 0);