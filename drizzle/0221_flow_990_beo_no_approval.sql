-- FLOW-990: a BEO has no approval. Every BEO is current as it stands, whatever
-- its status said (beos.status, approved_at, approved_by and beo_changes.marked
-- stay in place, unused). Requests still waiting are closed; nobody is notified.
UPDATE "approval_requests" SET "status" = 'withdrawn', "comment" = 'BEOs no longer need approval', "decided_at" = now()
WHERE "subject_type" = 'beo' AND "status" = 'pending';--> statement-breakpoint
-- A BEO that had parts of its own when it was built from a proposal shows both:
-- the proposal's, and its event's records with its run of show, areas, checklist
-- and notes. Its components were edited in the document.
UPDATE "beos" b SET
  "document" = jsonb_set(b."document", '{beo,fromEvent}', 'true'),
  "components" = coalesce(nullif(b."document"->'beo'->>'components', ''), b."components")
WHERE jsonb_typeof(b."document"->'beo') = 'object' AND coalesce(b."document"->'beo'->>'fromEvent', 'false') <> 'true'
  AND (b."setup_details" <> '' OR b."additional_notes" <> ''
    OR EXISTS (SELECT 1 FROM "beo_run_of_show" r WHERE r."beo_id" = b."id" AND r."archived_at" IS NULL)
    OR EXISTS (SELECT 1 FROM "beo_checklist_items" c WHERE c."beo_id" = b."id" AND c."archived_at" IS NULL AND c."checked_at" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "beo_areas" a WHERE a."beo_id" = b."id" AND a."archived_at" IS NULL AND (a."notes" <> ''
      OR EXISTS (SELECT 1 FROM "attachments" f WHERE f."record_type" = 'beo_area' AND f."record_id" = a."id" AND f."archived_at" IS NULL))));--> statement-breakpoint
-- The PDF each upcoming event's BEO keeps in Documents is made from the BEO as it
-- is now, one a minute, starting once the new version is serving.
INSERT INTO "jobs" ("type", "payload", "run_at", "idempotency_key")
SELECT 'beo.render', jsonb_build_object('beoId', b."id"),
  now() + interval '1 hour' + interval '1 minute' * row_number() OVER (ORDER BY e."starts_at", b."id"),
  'beo.render:' || b."id" || ':current'
FROM "beos" b JOIN "events" e ON e."id" = b."event_id"
WHERE b."archived_at" IS NULL AND e."archived_at" IS NULL AND e."starts_at" >= now()
ON CONFLICT ("idempotency_key") DO NOTHING;
