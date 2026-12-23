-- FLOW-1030: a lead and its event share one name. Where the two were renamed
-- apart, the lead takes its event's name; one whose shown name (its event name,
-- else who inquired) is already the event's is left as it is.
UPDATE "leads" l SET "event_name" = e."title"
FROM "events" e
WHERE e."id" = l."event_id" AND l."archived_at" IS NULL AND btrim(e."title") <> ''
  AND left(coalesce(nullif(btrim(l."event_name"), ''), nullif(btrim(l."name"), ''), 'New inquiry'), 200) <> e."title";
