-- Stock movements stay append-only, with one way out: Delete permanently of an
-- archived item takes its movements. The purge names the item for its own
-- transaction (flowbase.purged_item, worker/records/settings/purge.ts); any other
-- delete, and every update, is still refused.
CREATE OR REPLACE FUNCTION "stock_movements_append_only"() RETURNS trigger
	LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
	IF TG_OP = 'DELETE'
		AND OLD."item_id"::text = pg_catalog.current_setting('flowbase.purged_item', true)
		AND EXISTS (SELECT 1 FROM "public"."all_inventory_items" WHERE "id" = OLD."item_id" AND "archived_at" IS NOT NULL)
	THEN
		RETURN OLD;
	END IF;
	RAISE EXCEPTION 'stock_movements is append-only; record a correcting movement instead';
END;
$$;
