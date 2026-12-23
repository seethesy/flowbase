-- FLOW-989: the Leads heading joined Sales. Its tabs are Pipeline, Leads,
-- Proposals, Invoices and Time Tracking; Overview, Contracts, Payment, Past
-- Events, Network, Analytics, Pricing and BEOs are pages of Sales with no tab.
-- Built-in keys: leads.overview is now sales.leads, any other leads.<tab> is
-- sales.<tab>.
--
-- The saved arrangement (ui_layout "app.navigation"): one Sales heading at the
-- first place either had, the five tabs in order, then the tabs an Admin put
-- under Leads or Sales. A tab an Admin moved under another heading stays there.
-- A page that lost its tab leaves the document, unless it was removed for
-- everyone, which it stays.
-- An Admin's own tab under Leads takes its page (layout, Notes, wording) and the
-- links to it along to Sales; its id gets a number when Sales already uses it, as
-- does an own tab of Sales whose id is now a built-in one's.
--
-- Who sees what (role_nav_hidden): every key follows its tab. A role with only
-- Leads or only Sales hidden gets that heading's tabs hidden one by one, so it
-- keeps seeing the other's; with both hidden, Sales is hidden.
DO $$
DECLARE
  five CONSTANT text[] := ARRAY['pipeline', 'leads', 'proposals', 'invoices', 'time-tracking'];
  pages CONSTANT text[] := ARRAY['overview', 'contracts', 'payment', 'past-events', 'network', 'analytics', 'pricing', 'beos'];
  builtins CONSTANT jsonb := '{
    "leads": ["overview", "proposals", "contracts", "payment", "beos"],
    "sales": ["overview", "pipeline", "past-events", "invoices", "network", "analytics", "pricing", "time-tracking"]
  }';
  doc jsonb;
  groups jsonb;
  heading jsonb;
  tab jsonb;
  headings jsonb := '{}';    -- "leads" and "sales" as saved, every built-in tab named
  only_one_removed boolean;
  taken text[];
  renames jsonb := '{}';     -- "<heading>.<old id>" of an own tab -> its id under Sales
  slots jsonb := '{}';       -- the five, by id
  extras jsonb := '[]';      -- what follows them
  hidden_keys jsonb := '{"leads": [], "sales": []}'; -- what hiding each heading hid
  next_groups jsonb := '[]';
  placed boolean := false;
  g text;
  home text;
  id text;
  base text;
  n integer;
  renamed record;
  page_from text;
  page_to text;
  link_from text;
  link_to text;
BEGIN
  SELECT "layout" INTO doc FROM "ui_layout" WHERE "page_key" = 'app.navigation';
  groups := COALESCE(doc->'groups', '[]'::jsonb);

  -- Both headings, with the built-in tabs the document doesn't name anywhere.
  FOREACH g IN ARRAY ARRAY['leads', 'sales'] LOOP
    SELECT value INTO heading FROM jsonb_array_elements(groups) WHERE value->>'id' = g LIMIT 1;
    heading := COALESCE(heading, jsonb_build_object('id', g, 'tabs', '[]'::jsonb));
    FOR id IN SELECT jsonb_array_elements_text(builtins->g) LOOP
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(groups) AS each_group, jsonb_array_elements(each_group->'tabs') AS each_tab
        WHERE NOT each_tab ? 'custom' AND each_tab->>'id' = id AND COALESCE(each_tab->>'from', each_group->>'id') = g
      ) THEN
        heading := jsonb_set(heading, '{tabs}', (heading->'tabs') || jsonb_build_object('id', id));
      END IF;
    END LOOP;
    headings := headings || jsonb_build_object(g, heading);
  END LOOP;
  only_one_removed := (headings->'leads' ? 'removed') <> (headings->'sales' ? 'removed');

  -- The ids under Sales: Sales' own tabs keep theirs unless a built-in has it now.
  SELECT five || pages || COALESCE(array_agg(value->>'id'), '{}') INTO taken
  FROM jsonb_array_elements(headings->'sales'->'tabs')
  WHERE value ? 'custom' AND NOT value->>'id' = ANY (five || pages);
  FOREACH g IN ARRAY ARRAY['sales', 'leads'] LOOP
    FOR tab IN SELECT value FROM jsonb_array_elements(headings->g->'tabs') WHERE value ? 'custom' LOOP
      base := tab->>'id';
      IF g = 'sales' AND NOT base = ANY (five || pages) THEN CONTINUE; END IF;
      id := base;
      n := 2;
      WHILE id = ANY (taken) LOOP
        id := base || '-' || n;
        n := n + 1;
      END LOOP;
      taken := taken || id;
      renames := renames || jsonb_build_object(g || '.' || base, id);
    END LOOP;
  END LOOP;

  -- Every tab under either heading, as it reads under Sales.
  FOREACH g IN ARRAY ARRAY['leads', 'sales'] LOOP
    FOR tab IN SELECT value FROM jsonb_array_elements(headings->g->'tabs') LOOP
      IF only_one_removed AND headings->g ? 'removed' AND NOT tab ? 'removed' THEN
        tab := tab || jsonb_build_object('removed', headings->g->'removed');
      END IF;
      id := tab->>'id';
      IF tab ? 'custom' THEN
        id := COALESCE(renames->>(g || '.' || id), id);
        extras := extras || (tab || jsonb_build_object('id', id));
        hidden_keys := jsonb_set(hidden_keys, ARRAY[g], (hidden_keys->g) || to_jsonb('sales.' || id));
        CONTINUE;
      END IF;
      home := COALESCE(tab->>'from', g);
      IF home NOT IN ('leads', 'sales') THEN
        extras := extras || tab;
        hidden_keys := jsonb_set(hidden_keys, ARRAY[g], (hidden_keys->g) || to_jsonb(home || '.' || id));
        CONTINUE;
      END IF;
      IF home = 'leads' AND id = 'overview' THEN
        id := 'leads';
        -- The Leads heading's icon goes to the Leads tab.
        IF NOT tab ? 'icon' AND headings->'leads' ? 'icon' THEN
          tab := tab || jsonb_build_object('icon', headings->'leads'->'icon');
        END IF;
      END IF;
      tab := (tab - 'from') || jsonb_build_object('id', id);
      hidden_keys := jsonb_set(hidden_keys, ARRAY[g], (hidden_keys->g) || to_jsonb('sales.' || id));
      IF id = ANY (five) THEN
        slots := slots || jsonb_build_object(id, tab);
      ELSIF id = ANY (pages) AND tab ? 'removed' AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(extras) WHERE value->>'id' = id AND NOT value ? 'custom' AND NOT value ? 'from'
      ) THEN
        extras := extras || tab;
      END IF;
    END LOOP;
  END LOOP;

  IF doc IS NOT NULL THEN
    heading := headings->'sales';
    IF only_one_removed THEN heading := heading - 'removed'; END IF;
    heading := jsonb_set(heading, '{tabs}', COALESCE(
      (SELECT jsonb_agg(slots->slot ORDER BY position) FROM unnest(five) WITH ORDINALITY AS each_slot(slot, position) WHERE slots ? slot),
      '[]'::jsonb) || extras);
    FOR tab IN SELECT value FROM jsonb_array_elements(groups) LOOP
      IF tab->>'id' IN ('leads', 'sales') AND NOT tab ? 'custom' THEN
        IF NOT placed THEN next_groups := next_groups || heading; END IF;
        placed := true;
        CONTINUE;
      END IF;
      -- Tabs moved here from Leads belong to Sales now.
      next_groups := next_groups || jsonb_set(tab, '{tabs}', COALESCE((
        SELECT jsonb_agg(CASE
          WHEN value->>'from' = 'leads' THEN value || jsonb_build_object('from', 'sales', 'id',
            CASE value->>'id' WHEN 'overview' THEN 'leads' ELSE value->>'id' END)
          ELSE value END ORDER BY position)
        FROM jsonb_array_elements(tab->'tabs') WITH ORDINALITY AS each_tab(value, position)
      ), '[]'::jsonb));
    END LOOP;
    -- With neither named, the code's order puts Sales in place.
    UPDATE "ui_layout" SET "layout" = jsonb_set(doc, '{groups}', next_groups), "updated_at" = now()
    WHERE "page_key" = 'app.navigation';
  END IF;

  -- The own tabs' pages, and what links to them.
  FOR renamed IN SELECT split_part(key, '.', 1) AS heading_id, split_part(key, '.', 2) AS old_id, value AS new_id FROM jsonb_each_text(renames) LOOP
    page_from := 'custom.' || renamed.heading_id || '.' || renamed.old_id;
    page_to := 'custom.sales.' || renamed.new_id;
    link_from := '/' || renamed.heading_id || '/p/' || renamed.old_id;
    link_to := '/sales/p/' || renamed.new_id;
    -- A page left at the new key by a tab deleted earlier goes first.
    DELETE FROM "ui_layout" WHERE "page_key" = page_to;
    DELETE FROM "ui_copy" WHERE starts_with("key", 'page-header.' || page_to || '.');
    UPDATE "notes_docs" SET "source" = NULL, "archived_at" = COALESCE("archived_at", now()) WHERE starts_with("source", page_to || ':');
    UPDATE "ui_layout" SET "page_key" = page_to WHERE "page_key" = page_from;
    UPDATE "ui_copy" SET "key" = 'page-header.' || page_to || substr("key", length('page-header.' || page_from) + 1)
    WHERE starts_with("key", 'page-header.' || page_from || '.');
    UPDATE "notes_docs" SET "source" = page_to || substr("source", length(page_from) + 1) WHERE starts_with("source", page_from || ':');
    UPDATE "ui_layout" SET "layout" = replace("layout"::text, '"page": "' || link_from || '"', '"page": "' || link_to || '"')::jsonb
    WHERE strpos("layout"::text, '"page": "' || link_from || '"') > 0;
    UPDATE "help_guides" SET "path" = link_to WHERE "path" = link_from;
  END LOOP;

  UPDATE "role_nav_hidden" SET "updated_at" = now(), "hidden" = (
    SELECT COALESCE(jsonb_agg(DISTINCT "keys"."key" ORDER BY "keys"."key"), '[]'::jsonb)
    FROM (
      SELECT CASE
        WHEN renames ? "item" THEN 'sales.' || (renames->>"item")
        WHEN "item" = 'leads.overview' THEN 'sales.leads'
        WHEN "item" LIKE 'leads.%' THEN 'sales.' || substr("item", 7)
        ELSE "item" END AS "key"
      FROM jsonb_array_elements_text("role_nav_hidden"."hidden") AS "item"
      WHERE "item" NOT IN ('leads', 'sales')
      UNION
      SELECT 'sales' WHERE "role_nav_hidden"."hidden" @> '["leads", "sales"]'::jsonb
      UNION
      SELECT jsonb_array_elements_text(hidden_keys->'leads')
      WHERE "role_nav_hidden"."hidden" ? 'leads' AND NOT "role_nav_hidden"."hidden" ? 'sales'
      UNION
      SELECT jsonb_array_elements_text(hidden_keys->'sales')
      WHERE "role_nav_hidden"."hidden" ? 'sales' AND NOT "role_nav_hidden"."hidden" ? 'leads'
    ) AS "keys"
  )
  WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text("hidden") AS "item" WHERE "item" IN ('leads', 'sales') OR "item" LIKE 'leads.%' OR renames ? "item");
END $$;
