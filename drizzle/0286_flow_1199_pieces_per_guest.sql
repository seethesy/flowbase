ALTER TABLE "kitchen_menu_lines" ADD COLUMN "planned_guests" integer;--> statement-breakpoint
ALTER TABLE "kitchen_menu_lines" ADD COLUMN "pieces" integer;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "pieces_per_guest" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "kitchen_menu_lines" ADD CONSTRAINT "kitchen_menu_lines_pieces_check" CHECK ("kitchen_menu_lines"."pieces" >= 0);--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_pieces_per_guest_check" CHECK ("recipes"."pieces_per_guest" > 0 and "recipes"."pieces_per_guest" <= 50);--> statement-breakpoint
-- The guest count behind the servings each line already has. A generated line nobody
-- changed was planned for everyone there was, however many guests came or left since;
-- any other line is compared with the event's guests of today.
UPDATE "kitchen_menu_lines" SET "planned_guests" = CASE
    WHEN "kitchen_menu_lines"."source_key" IS NOT NULL AND NOT "kitchen_menu_lines"."edited" AND "events"."servings_count" IS NULL
      THEN COALESCE(round("kitchen_menu_lines"."planned_quantity")::integer, "events"."guest_count")
    ELSE "events"."guest_count"
  END
FROM "kitchen_menus" JOIN "events" ON "events"."id" = "kitchen_menus"."event_id"
WHERE "kitchen_menus"."id" = "kitchen_menu_lines"."menu_id";
