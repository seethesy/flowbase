-- Every position gets its pay settings: a color, one after the other in the
-- list's order, and Approves Hours for the captain's position only.
INSERT INTO "position_pay" ("position_id", "color", "approves_hours")
SELECT "id",
	(ARRAY['green', 'purple', 'orange', 'yellow', 'blue', 'teal'])[1 + ((row_number() OVER (ORDER BY ("archived_at" IS NOT NULL), "sort_order", "label"))::int - 1) % 6],
	lower(btrim("label")) = 'catering lead/captain' AND "archived_at" IS NULL
FROM "list_values" WHERE "list_key" = 'staff_position'
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A person's pay becomes their own rate for All Positions, from the day it was
-- added. The name is matched to the directory once: listed people first. A name
-- that matches nobody stays with the row.
INSERT INTO "staff_rates" ("created_at", "created_by", "updated_by", "user_id", "staff_name", "pay_type", "rate_cents", "effective_from")
SELECT pay."created_at", pay."created_by", pay."updated_by", person."id", btrim(pay."staff_full_name"),
	coalesce(pay."pay_type", 'hourly'), pay."rate_cents", (pay."created_at" AT TIME ZONE 'America/New_York')::date
FROM "staff_pay" pay
LEFT JOIN LATERAL (
	SELECT "id" FROM "users"
	WHERE lower(btrim(coalesce(nullif("name", ''), "email"))) = lower(btrim(pay."staff_full_name"))
	ORDER BY ("archived_at" IS NULL AND "status" <> 'revoked') DESC, "created_at" DESC LIMIT 1
) person ON true
WHERE pay."archived_at" IS NULL
	AND (pay."pay_type" IS NOT NULL OR pay."rate_cents" IS NOT NULL OR pay."second_rate_cents" IS NULL)
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A second rate becomes their own rate for the position its label names. One
-- whose label names no position keeps the label, and counts for nothing until
-- someone picks the position. A salary has no second salary: that rate is hourly.
INSERT INTO "staff_rates" ("created_at", "created_by", "updated_by", "user_id", "staff_name", "position_id", "unplaced_label", "pay_type", "rate_cents", "effective_from")
SELECT pay."created_at", pay."created_by", pay."updated_by", person."id", btrim(pay."staff_full_name"),
	position."id", CASE WHEN position."id" IS NULL THEN btrim(pay."second_rate_label") END,
	CASE WHEN pay."pay_type" = 'per_event' THEN 'per_event' ELSE 'hourly' END, pay."second_rate_cents",
	(pay."created_at" AT TIME ZONE 'America/New_York')::date
FROM "staff_pay" pay
LEFT JOIN LATERAL (
	SELECT "id" FROM "users"
	WHERE lower(btrim(coalesce(nullif("name", ''), "email"))) = lower(btrim(pay."staff_full_name"))
	ORDER BY ("archived_at" IS NULL AND "status" <> 'revoked') DESC, "created_at" DESC LIMIT 1
) person ON true
LEFT JOIN LATERAL (
	SELECT "id" FROM "list_values"
	WHERE "list_key" = 'staff_position' AND "archived_at" IS NULL AND lower(btrim("label")) = lower(btrim(pay."second_rate_label"))
	LIMIT 1
) position ON true
WHERE pay."archived_at" IS NULL AND pay."second_rate_cents" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Pay exceptions keep their person by id too, and one for a project is paid in
-- the period of the day it was added.
UPDATE "staff_pay_exceptions" exception
SET "user_id" = (
		SELECT "id" FROM "users"
		WHERE lower(btrim(coalesce(nullif("name", ''), "email"))) = lower(btrim(exception."staff_full_name"))
		ORDER BY ("archived_at" IS NULL AND "status" <> 'revoked') DESC, "created_at" DESC LIMIT 1
	),
	"pay_date" = CASE WHEN exception."project" IS NOT NULL THEN (exception."created_at" AT TIME ZONE 'America/New_York')::date END;
