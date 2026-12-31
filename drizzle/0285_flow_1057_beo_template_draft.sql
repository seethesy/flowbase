-- The company "Base default BEO" gets the color layout (one page of Food, Schedule,
-- Drinks and Staff, then the pull list, the layout and the setup) in its draft only.
-- The live version is not touched, so no BEO prints differently until an Admin
-- publishes. Only a draft with no unpublished changes (the draft equals the live
-- version) is rewritten; personal copies are not. The draft keeps its logo,
-- watermark, fonts and margins, and the blocks an Admin added: one above the first
-- section stays above it, the others follow Photos. Page breaks are left out,
-- because the new layout says where its pages start.

WITH "base" AS (
  SELECT '[{"id":"header","kind":"locked","name":"Booking Manager","content":{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"Booking Manager","marks":[{"type":"bold"}]}]},{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salesperson}"}]},{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salespersonPhone}"}]},{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salespersonEmail}"}]}]},"repeat":true},{"id":"summary","kind":"fields","name":"Event Summary","fields":["clientName","phone","location","guestCount","date","time"],"groupBreaks":[],"schedule":false},{"id":"menu","kind":"priced","section":"catering_quote","heading":"Food","optional":false,"aliases":["FOOD","MENU"]},{"id":"timeline","kind":"fields","name":"Schedule","fields":[],"groupBreaks":[],"schedule":true},{"id":"drinks","kind":"priced","section":"drinks","heading":"Drinks","optional":false,"aliases":[]},{"id":"staff","kind":"priced","section":"staffing","heading":"Staff","optional":false,"aliases":[]},{"id":"pull-list","kind":"event","part":"pull_lists","heading":"Pull List"},{"id":"layout","kind":"event","part":"layout","heading":"Layout"},{"id":"setup","kind":"priced","section":"rentals","heading":"Setup and Decor List","optional":false,"aliases":["SET UP","SETUP / DECOR","DECOR"]},{"id":"photos","kind":"photos","heading":"Photos of the Space","maxPhotos":12,"perRow":3},{"id":"details","kind":"event","part":"details","heading":"More Event Details"},{"id":"notes","kind":"event","part":"notes","heading":"Additional Notes"},{"id":"custom","kind":"custom","name":"Custom sections"},{"id":"cleanup","kind":"event","part":"cleanup","heading":"Cleanup Checklist"},{"id":"run-of-show","kind":"event","part":"run_of_show","heading":"Run of Show"}]'::jsonb AS "blocks",
    '{"bodyFont":"Helvetica","headingFont":"Helvetica","accent":"#1b211e","highlight":"#f6d6d6","categoryFill":"#fdf1cf","totalFill":"#fbe39c","logo":null,"watermark":null,"watermarkOpacity":0.28,"colors":{"header":"#1f3a2e","heading":"#2f6f55","tint":"#e6f1ea","alert":"#9b2c1d"},"margins":{"top":0.4,"side":0.46,"bottom":0.4}}'::jsonb AS "style",
    '{"order":[],"sections":{"menu":{"width":"half","share":"left","columns":1,"fit":"fit","newPage":"off","split":true,"hideHeading":false},"timeline":{"width":"half","share":"even","columns":1,"fit":"fit","newPage":"off","split":true,"hideHeading":false},"drinks":{"width":"half","share":"left","columns":1,"fit":"fit","newPage":"off","split":true,"hideHeading":false},"staff":{"width":"half","share":"even","columns":1,"fit":"fit","newPage":"off","split":true,"hideHeading":false},"pull-list":{"width":"full","share":"even","columns":1,"fit":"fit","newPage":"soft","split":true,"hideHeading":false},"layout":{"width":"full","share":"even","columns":1,"fit":"fit","newPage":"off","split":false,"hideHeading":false},"setup":{"width":"full","share":"even","columns":1,"fit":"fit","newPage":"soft","split":true,"hideHeading":false}},"leaving":["staff","timeline"],"continued":false,"breaks":[],"inserts":[],"lines":{}}'::jsonb AS "layout"
), "target" AS (
  SELECT "t"."id", "t"."draft"
  FROM "document_templates" "t"
  JOIN "document_template_versions" "v" ON "v"."id" = "t"."live_version_id"
  WHERE "t"."name" = 'Base default BEO' AND "t"."document_type" = 'beo'
    AND "t"."owner_id" IS NULL AND "t"."archived_at" IS NULL AND "t"."draft" = "v"."content"
), "own" AS (
  SELECT "target"."id", "o"."block", "o"."at",
    "o"."block"->>'id' IN ('summary', 'menu', 'drinks', 'staff', 'timeline', 'setup', 'custom', 'photos') AS "starter"
  FROM "target" CROSS JOIN LATERAL jsonb_array_elements("target"."draft"->'blocks') WITH ORDINALITY AS "o"("block", "at")
), "placed" AS (
  SELECT "target"."id", "b"."at" * 1000 AS "at", "b"."block"
  FROM "target" CROSS JOIN "base"
  CROSS JOIN LATERAL jsonb_array_elements("base"."blocks") WITH ORDINALITY AS "b"("block", "at")
  UNION ALL
  -- Blocks an Admin added, in their order; a new section's id is taken, so one
  -- that has it gets another. The Custom slot is there once.
  SELECT "own"."id",
    "own"."at" + 1000 * CASE
      WHEN "own"."at" < (SELECT min("first"."at") FROM "own" AS "first" WHERE "first"."id" = "own"."id" AND "first"."starter") THEN 1
      ELSE (SELECT "p"."at" FROM jsonb_array_elements("base"."blocks") WITH ORDINALITY AS "p"("block", "at") WHERE "p"."block"->>'id' = 'photos')
    END,
    CASE WHEN "base"."blocks" @> jsonb_build_array(jsonb_build_object('id', "own"."block"->>'id'))
      THEN "own"."block" || jsonb_build_object('id', left("own"."block"->>'id', 50) || '-added') ELSE "own"."block" END
  FROM "own" CROSS JOIN "base"
  WHERE NOT "own"."starter" AND "own"."block"->>'kind' NOT IN ('page_break', 'custom')
)
UPDATE "document_templates" SET
  "draft" = jsonb_build_object(
    'style', "base"."style" || (
      SELECT COALESCE(jsonb_object_agg("kept"."key", "kept"."value"), '{}'::jsonb)
      FROM jsonb_each("document_templates"."draft"->'style') AS "kept"
      WHERE "kept"."key" IN ('logo', 'watermark', 'watermarkOpacity', 'bodyFont', 'headingFont', 'margins')
    ),
    'layout', "base"."layout",
    'blocks', (SELECT jsonb_agg("placed"."block" ORDER BY "placed"."at") FROM "placed" WHERE "placed"."id" = "document_templates"."id")
  ),
  "updated_at" = now()
FROM "base"
WHERE "document_templates"."id" IN (SELECT "id" FROM "target");
