-- The company "Base default proposal" gets the house layout (cover page, page
-- breaks, optional Drinks, Staffing and Rentals, signature lines under the
-- Contract, the centred menu) in its draft only. The live version is not
-- touched, so no proposal prints differently until an Admin publishes. Only a
-- draft with no unpublished changes (the draft equals the live version) is
-- rewritten; personal copies are not. The draft keeps its style (logo,
-- watermark, fonts, colours, margins) and its own copy of each starter block
-- (the Header, Event details, About, Team, menu, Breakdown and Contract wording
-- an Admin changed); a starter block the draft no longer has comes back from
-- the house layout, and blocks an Admin added follow Photos.

WITH "house" AS (
  SELECT '[{"id":"header","kind":"locked","name":"Header","content":{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salesperson} {salespersonTitle}","marks":[{"type":"bold"}]}]},{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salespersonEmail}","marks":[{"type":"bold"}]}]},{"type":"paragraph","attrs":{"textAlign":"right"},"content":[{"type":"text","text":"{salespersonPhone}","marks":[{"type":"bold"}]}]}]},"repeat":true},{"id":"fields","kind":"fields","name":"Event details","fields":["clientName","phone","email","location","guestCount","date","duration"],"groupBreaks":["email"],"schedule":true},{"id":"break-cover","kind":"page_break"},{"id":"about","kind":"locked","name":"About Our Company","content":{"type":"doc","content":[{"type":"heading","attrs":{"level":2,"textAlign":"center"},"content":[{"type":"text","text":"ABOUT OUR COMPANY"}]},{"type":"paragraph","content":[{"type":"text","text":"Replace this with a few sentences about the business: who you are, how long you have been catering, and what makes an event with you special."}]}]},"repeat":false},{"id":"team","kind":"team","heading":"THE TEAM"},{"id":"break-team","kind":"page_break"},{"id":"catering","kind":"priced","section":"catering_quote","heading":"CATERING QUOTE","optional":false,"aliases":["FOOD","MENU"]},{"id":"drinks","kind":"priced","section":"drinks","heading":"DRINKS","optional":true,"aliases":[]},{"id":"break-menu","kind":"page_break"},{"id":"staffing","kind":"priced","section":"staffing","heading":"STAFFING","optional":true,"aliases":[]},{"id":"rentals","kind":"priced","section":"rentals","heading":"RENTALS","optional":true,"aliases":["SET UP","RENTALS"]},{"id":"custom","kind":"custom","name":"Custom sections"},{"id":"photos","kind":"photos","heading":"PHOTOS","maxPhotos":12,"perRow":2},{"id":"break-breakdown","kind":"page_break"},{"id":"breakdown","kind":"breakdown","heading":"ESTIMATED BREAKDOWN","adjustments":[{"id":"service-fee","label":"Service fee","type":"fee","mode":"percent","amount":20,"appliesTo":"all"},{"id":"sales-tax","label":"Sales tax","type":"tax","mode":"percent","amount":6,"appliesTo":"all"},{"id":"meal-tax","label":"Meal tax","type":"tax","mode":"percent","amount":4,"appliesTo":["catering_quote","drinks","staffing"]}]},{"id":"break-contract","kind":"page_break"},{"id":"contract","kind":"locked","name":"Contract","content":{"type":"doc","content":[{"type":"heading","attrs":{"level":2,"textAlign":"center"},"content":[{"type":"text","text":"CONTRACT"}]},{"type":"paragraph","content":[{"type":"text","text":"This agreement is between the caterer and {clientName} for {eventTitle} on {date} at {location} for {guestCount} guests."}]},{"type":"paragraph","content":[{"type":"text","text":"Replace this with your terms: deposit, final guest count deadline, cancellation and payment schedule."}]}]},"repeat":false,"signatureLines":true}]'::jsonb AS "blocks"
), "target" AS (
  SELECT "t"."id", "t"."draft"
  FROM "document_templates" "t"
  JOIN "document_template_versions" "v" ON "v"."id" = "t"."live_version_id"
  WHERE "t"."name" = 'Base default proposal' AND "t"."document_type" = 'proposal'
    AND "t"."owner_id" IS NULL AND "t"."archived_at" IS NULL AND "t"."draft" = "v"."content"
), "placed" AS (
  -- The house blocks in order, each the draft's own copy when it has one.
  SELECT "target"."id", "h"."at" * 1000 AS "at",
    CASE
      WHEN "d"."block" IS NULL THEN "h"."block"
      WHEN "h"."block"->>'id' IN ('drinks', 'staffing', 'rentals') THEN "d"."block" || '{"optional":true}'::jsonb
      WHEN "h"."block"->>'id' = 'contract' THEN "d"."block" || '{"signatureLines":true}'::jsonb
      ELSE "d"."block"
    END AS "block"
  FROM "target" CROSS JOIN "house"
  CROSS JOIN LATERAL jsonb_array_elements("house"."blocks") WITH ORDINALITY AS "h"("block", "at")
  LEFT JOIN LATERAL (
    SELECT "own"."block" FROM jsonb_array_elements("target"."draft"->'blocks') AS "own"("block")
    WHERE "h"."block"->>'kind' <> 'page_break'
      AND "own"."block"->>'id' = "h"."block"->>'id' AND "own"."block"->>'kind' = "h"."block"->>'kind'
    LIMIT 1
  ) "d" ON true
  UNION ALL
  -- Blocks an Admin added, in their order, after Photos.
  SELECT "target"."id",
    (SELECT "p"."at" FROM jsonb_array_elements("house"."blocks") WITH ORDINALITY AS "p"("block", "at") WHERE "p"."block"->>'id' = 'photos') * 1000 + "own"."at",
    "own"."block"
  FROM "target" CROSS JOIN "house"
  CROSS JOIN LATERAL jsonb_array_elements("target"."draft"->'blocks') WITH ORDINALITY AS "own"("block", "at")
  WHERE "own"."block"->>'kind' <> 'page_break'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements("house"."blocks") AS "known"("block")
      WHERE "known"."block"->>'id' = "own"."block"->>'id' AND "known"."block"->>'kind' = "own"."block"->>'kind'
    )
)
UPDATE "document_templates" SET
  "draft" = "document_templates"."draft" || jsonb_build_object(
    'style', '{"menuLayout":"centred"}'::jsonb || COALESCE("document_templates"."draft"->'style', '{}'::jsonb),
    'blocks', (SELECT jsonb_agg("placed"."block" ORDER BY "placed"."at") FROM "placed" WHERE "placed"."id" = "document_templates"."id")
  ),
  "updated_at" = now()
WHERE "document_templates"."id" IN (SELECT "id" FROM "target");
