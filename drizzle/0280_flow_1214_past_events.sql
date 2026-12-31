-- Nobody is asked for their hours on an event that has already ended. An event
-- without a date yet has none to be over.
UPDATE "events" SET "asks_hours" = false
WHERE "status" = 'finished' OR (NOT "date_tbd" AND coalesce("ends_at", "starts_at") < now());
