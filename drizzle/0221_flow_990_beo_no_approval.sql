-- FLOW-990: a BEO has no approval. Every BEO is current as it stands, whatever
-- its status said (beos.status, approved_at, approved_by and beo_changes.marked
-- stay in place, unused). Requests still waiting are closed; nobody is notified.
UPDATE "approval_requests" SET "status" = 'withdrawn', "comment" = 'BEOs no longer need approval', "decided_at" = now()
WHERE "subject_type" = 'beo' AND "status" = 'pending';--> statement-breakpoint
-- The PDF each upcoming event's BEO keeps in Documents is made from the BEO as it
-- is now, one a minute, starting once the new version is serving.
INSERT INTO "jobs" ("type", "payload", "run_at", "idempotency_key")
SELECT 'beo.render', jsonb_build_object('beoId', b."id"),
  now() + interval '1 hour' + interval '1 minute' * row_number() OVER (ORDER BY e."starts_at", b."id"),
  'beo.render:' || b."id" || ':current'
FROM "beos" b JOIN "events" e ON e."id" = b."event_id"
WHERE b."archived_at" IS NULL AND e."archived_at" IS NULL AND e."starts_at" >= now()
ON CONFLICT ("idempotency_key") DO NOTHING;
