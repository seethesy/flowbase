-- Shows the one card of Settings › Company › Defaults and of its SMS page again
-- where the saved layout keeps it off the page. Only these two rows of
-- ui_layout are read or changed; the settings themselves live in another table.
--   * A card hidden, deleted, listed twice or placed where the grid has no cell
--     is taken out of the layout: the page puts a card its layout lacks back
--     in its default place. Its saved field grid goes with it, so the card
--     shows every setting. The page's other cards and texts stay.
--   * A field grid that shows no field is removed: the card shows them all.
--   * A layout no version can be read from is deleted: the page then has none
--     and shows its default.
-- A layout that shows its card is not touched, so a second run changes nothing.
DO $$
DECLARE
  page record;
  card record;
  version int;
  grid_row jsonb;
  line jsonb;
  shown int;
  next_layout jsonb;
BEGIN
  FOR page IN
    SELECT "id", "layout", CASE "page_key" WHEN 'settings.defaults' THEN 'defaults' ELSE 'sms-settings' END AS card_id
    FROM "ui_layout" WHERE "page_key" IN ('settings.defaults', 'settings.sms')
  LOOP
    -- Any error in this inner block means a value of the wrong type.
    BEGIN
      version := (page.layout ->> 'version')::int;
      IF jsonb_typeof(page.layout) IS DISTINCT FROM 'object' OR version IS NULL OR version NOT BETWEEN 1 AND 8
        OR jsonb_typeof(page.layout -> 'blocks') IS DISTINCT FROM 'array'
        OR jsonb_typeof(COALESCE(page.layout -> 'tables', '{}')) <> 'object'
        OR jsonb_typeof(COALESCE(page.layout -> 'fieldBoxes', '{}')) <> 'object'
        OR (version > 1 AND jsonb_typeof(page.layout #> '{grid,rows}') IS DISTINCT FROM 'array')
        OR (version BETWEEN 2 AND 4 AND jsonb_typeof(page.layout #> '{grid,cols}') IS DISTINCT FROM 'array')
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(page.layout -> 'blocks') AS block
          WHERE jsonb_typeof(block -> 'id') IS DISTINCT FROM 'string' OR jsonb_typeof(block -> 'kind') IS DISTINCT FROM 'string'
            OR (block ->> 'x')::int IS NULL OR (block ->> 'y')::int IS NULL OR (block ->> 'w')::int IS NULL OR (block ->> 'h')::int IS NULL
        )
        OR (version > 4 AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(page.layout #> '{grid,rows}') AS entry
          WHERE (entry ->> 'height')::int IS NULL OR jsonb_typeof(entry -> 'cols') IS DISTINCT FROM 'array'
            OR jsonb_typeof(COALESCE(entry -> 'merges', '[]')) <> 'array' OR jsonb_typeof(COALESCE(entry -> 'stacks', '[]')) <> 'array'
        ))
      THEN
        DELETE FROM "ui_layout" WHERE "id" = page.id;
        CONTINUE;
      END IF;

      -- How many times the layout shows the card in a cell of its grid.
      shown := 0;
      FOR card IN
        SELECT block, (block ->> 'x')::int AS x, (block ->> 'y')::int AS y, (block ->> 'w')::int AS w, (block ->> 'h')::int AS h,
          (block ->> 'at')::int AS at, (block ->> 'sub')::int AS sub
        FROM jsonb_array_elements(page.layout -> 'blocks') AS block
        WHERE block ->> 'kind' = 'builtin' AND block ->> 'id' = page.card_id
      LOOP
        CONTINUE WHEN COALESCE((card.block ->> 'hidden')::boolean, false)
          OR COALESCE((card.block ->> 'removed')::boolean, false)
          OR COALESCE(jsonb_typeof(card.block -> 'deleted'), 'null') <> 'null'
          OR card.x < 0 OR card.y < 0 OR card.w < 1 OR card.h < 1;
        IF version = 1 THEN
          CONTINUE WHEN card.x + card.w > 12;
        ELSIF version < 5 THEN
          CONTINUE WHEN card.x + card.w > jsonb_array_length(page.layout #> '{grid,cols}')
            OR card.y + card.h > jsonb_array_length(page.layout #> '{grid,rows}');
        ELSE
          -- The row, or the row of a stack, holding the card: one whole cell or
          -- merged area of it, and not a cell split into a stack.
          grid_row := page.layout #> '{grid,rows}' -> card.y;
          line := grid_row;
          IF card.at IS NOT NULL OR card.sub IS NOT NULL THEN
            SELECT stack -> 'rows' -> card.sub INTO line
            FROM jsonb_array_elements(COALESCE(grid_row -> 'stacks', '[]')) AS stack
            WHERE (stack ->> 'x')::int = card.at;
          ELSE
            CONTINUE WHEN EXISTS (
              SELECT 1 FROM jsonb_array_elements(COALESCE(grid_row -> 'stacks', '[]')) AS stack
              WHERE card.x < (stack ->> 'x')::int + (stack ->> 'w')::int AND (stack ->> 'x')::int < card.x + card.w
            );
          END IF;
          CONTINUE WHEN line IS NULL OR card.h <> 1 OR card.x + card.w > jsonb_array_length(line -> 'cols');
          CONTINUE WHEN (card.w > 1 OR EXISTS (
              SELECT 1 FROM jsonb_array_elements(COALESCE(line -> 'merges', '[]')) AS merge
              WHERE card.x >= (merge ->> 'x')::int AND card.x < (merge ->> 'x')::int + (merge ->> 'w')::int
            )) AND NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements(COALESCE(line -> 'merges', '[]')) AS merge
              WHERE card.x = (merge ->> 'x')::int AND card.w = (merge ->> 'w')::int
            );
        END IF;
        shown := shown + 1;
      END LOOP;

      next_layout := page.layout;
      IF shown <> 1 THEN
        next_layout := jsonb_set(next_layout #- ARRAY['fieldBoxes', page.card_id], '{blocks}', (
          SELECT COALESCE(jsonb_agg(entry.block ORDER BY entry.position), '[]')
          FROM jsonb_array_elements(page.layout -> 'blocks') WITH ORDINALITY AS entry(block, position)
          WHERE NOT (entry.block ->> 'kind' = 'builtin' AND entry.block ->> 'id' = page.card_id)
        ));
      ELSIF page.layout -> 'fieldBoxes' ? page.card_id AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(page.layout -> 'fieldBoxes' -> page.card_id -> 'boxes') AS box
        WHERE box ->> 'kind' = 'field' AND NOT COALESCE((box ->> 'removed')::boolean, false)
          AND COALESCE(jsonb_typeof(box -> 'deleted'), 'null') = 'null'
      ) THEN
        next_layout := next_layout #- ARRAY['fieldBoxes', page.card_id];
      END IF;
      IF next_layout <> page.layout THEN
        UPDATE "ui_layout" SET "layout" = next_layout, "updated_at" = now() WHERE "id" = page.id;
      END IF;
    EXCEPTION WHEN data_exception THEN
      DELETE FROM "ui_layout" WHERE "id" = page.id;
    END;
  END LOOP;
END $$;
