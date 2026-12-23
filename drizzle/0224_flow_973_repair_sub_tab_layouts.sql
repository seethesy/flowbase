-- Repairs the saved layouts of the six Settings sub-tab pages that were copied
-- from Company, Staff and Collector health without their tables part and with
-- every grid row of the page they came from. A layout without tables is such a
-- copy (saving a page always writes them): it gets the missing parts, and the
-- grid rows no block sits in are removed, the blocks below moving up. Cards,
-- row heights and styles stay as they are. A layout that has its tables only
-- gets a missing fieldBoxes. Complete layouts and other pages are not touched.
WITH broken AS (
  SELECT id, layout FROM "ui_layout"
  WHERE "page_key" IN ('settings.notifications', 'settings.defaults', 'settings.sms', 'settings.roles',
      'settings.staff-navigation', 'settings.sms-outbox')
    AND jsonb_typeof(layout -> 'blocks') = 'array'
    AND NOT (layout ? 'tables' AND layout ? 'fieldBoxes')
), grid_rows AS (
  SELECT broken.id, (entry.position - 1)::int AS y, entry.line,
    EXISTS (
      SELECT 1 FROM jsonb_array_elements(broken.layout -> 'blocks') AS block
      WHERE entry.position - 1 >= (block ->> 'y')::int
        AND entry.position - 1 < (block ->> 'y')::int + GREATEST(COALESCE((block ->> 'h')::int, 1), 1)
    ) OR EXISTS (
      -- A row under a cell merged down belongs to that cell.
      SELECT 1 FROM jsonb_array_elements(broken.layout #> '{grid,rows}') WITH ORDINALITY AS above(line, position)
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(above.line -> 'downs', '[]'::jsonb)) AS down
      WHERE jsonb_typeof(above.line) = 'object'
        AND entry.position >= above.position AND entry.position < above.position + (down ->> 'h')::int
    ) AS held
  FROM broken
  CROSS JOIN LATERAL jsonb_array_elements(broken.layout #> '{grid,rows}') WITH ORDINALITY AS entry(line, position)
  WHERE NOT broken.layout ? 'tables'
    AND jsonb_typeof(broken.layout #> '{grid,rows}') = 'array'
    -- An older grid's regions name their rows, so such a grid keeps them all.
    AND COALESCE(broken.layout #> '{grid,regions}', '[]'::jsonb) = '[]'::jsonb
), kept AS (
  SELECT id, jsonb_agg(line ORDER BY y) FILTER (WHERE held) AS lines
  FROM grid_rows GROUP BY id
  HAVING bool_or(held) AND NOT bool_and(held)
), closed AS (
  SELECT broken.id, jsonb_build_object(
    'grid', (broken.layout -> 'grid') || jsonb_build_object('rows', kept.lines),
    'blocks', (
      SELECT jsonb_agg(entry.block || jsonb_build_object('y', (
        SELECT count(*) FROM grid_rows AS above
        WHERE above.id = broken.id AND above.held AND above.y < (entry.block ->> 'y')::int
      )) ORDER BY entry.position)
      FROM jsonb_array_elements(broken.layout -> 'blocks') WITH ORDINALITY AS entry(block, position)
    )
  ) AS parts
  FROM broken JOIN kept ON kept.id = broken.id
)
UPDATE "ui_layout" AS target
SET "layout" = target.layout
    || jsonb_build_object('tables', COALESCE(target.layout -> 'tables', '{}'::jsonb),
      'fieldBoxes', COALESCE(target.layout -> 'fieldBoxes', '{}'::jsonb))
    || COALESCE(closed.parts, '{}'::jsonb),
  "updated_at" = now()
FROM broken LEFT JOIN closed ON closed.id = broken.id
WHERE target.id = broken.id;
