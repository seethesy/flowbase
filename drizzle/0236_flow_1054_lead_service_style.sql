-- FLOW-1054: a lead shows its own service style, kept in step with its event's
-- by each save. A lead whose event was given another one takes the event's.
UPDATE "leads" l SET "food_service_style" = e."food_service_style"
FROM "events" e
WHERE e."id" = l."event_id" AND l."food_service_style" <> e."food_service_style";
