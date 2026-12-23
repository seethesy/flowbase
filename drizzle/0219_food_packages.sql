CREATE TABLE "food_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"name" text NOT NULL,
	"client_description" text DEFAULT '' NOT NULL,
	"mode" text NOT NULL,
	"price_cents" integer NOT NULL,
	"menu_items" jsonb NOT NULL,
	CONSTRAINT "food_packages_mode_check" CHECK ("food_packages"."mode" in ('per_guest', 'flat')),
	CONSTRAINT "food_package_valid" CHECK (trim("food_packages"."name") <> '' and "food_packages"."price_cents" >= 0 and jsonb_array_length("food_packages"."menu_items") > 0)
);
--> statement-breakpoint
ALTER TABLE "food_packages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "food_package_name" ON "food_packages" USING btree (lower(trim("name")));