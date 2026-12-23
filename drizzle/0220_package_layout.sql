-- Carry the built-in card and its grid coordinates, without copying unrelated
-- inventory fields, tables, custom cards or title overrides.
INSERT INTO ui_layout (page_key, layout, created_by, updated_by)
SELECT 'kitchen.packages', jsonb_build_object(
  'version', layout->'version', 'grid', layout->'grid', 'blocks', jsonb_build_array(card)) || jsonb_strip_nulls(jsonb_build_object(
  'rows', (SELECT jsonb_object_agg(key, value) FROM jsonb_each(layout->'rows')
           WHERE key LIKE 'settings.drink-packages.%'),
  'headers', (SELECT jsonb_object_agg(key, value) FROM jsonb_each(layout->'headers')
              WHERE key LIKE 'settings.drink-packages.%'),
  'texts', (SELECT jsonb_object_agg(key, value) FROM jsonb_each(layout->'texts')
            WHERE key LIKE 'settings.drink-packages.%')
)), created_by, updated_by
FROM ui_layout CROSS JOIN LATERAL jsonb_array_elements(layout->'blocks') AS card
WHERE page_key = 'settings.inventory' AND card->>'kind' = 'builtin' AND card->>'id' = 'drink-packages'
ON CONFLICT (page_key) DO NOTHING;
--> statement-breakpoint
UPDATE ui_layout SET layout = jsonb_set(layout, '{blocks}', COALESCE((
  SELECT jsonb_agg(card ORDER BY pos)
  FROM jsonb_array_elements(layout->'blocks') WITH ORDINALITY AS items(card, pos)
  WHERE NOT (card @> '{"kind":"builtin","id":"drink-packages"}')
), '[]'::jsonb))
WHERE page_key = 'settings.inventory' AND layout->'blocks' @> '[{"kind":"builtin","id":"drink-packages"}]';
