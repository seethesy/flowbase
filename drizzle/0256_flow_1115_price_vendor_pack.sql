ALTER TABLE "inventory_cost_history" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD COLUMN "vendor_name" text;--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD COLUMN "purchase_unit" text;--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD COLUMN "pack_count" integer;--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD COLUMN "each_size_quantity" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD COLUMN "each_size_unit" text;--> statement-breakpoint
ALTER TABLE "inventory_cost_history" ADD CONSTRAINT "inventory_cost_history_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;