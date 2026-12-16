-- FLOW-902: Settings › Fields lists Lead and Event as separate record types.
-- The Event row held the hidden fields of both. The Lead type takes the ones a
-- lead has (a field both have, such as Guests, stays hidden on both), and the
-- Event row keeps only an event's own fields. Safe to run twice: an existing
-- Lead row is left alone.
ALTER TABLE "field_availability" DROP CONSTRAINT "field_availability_record_type_check";--> statement-breakpoint
ALTER TABLE "field_availability" ADD CONSTRAINT "field_availability_record_type_check" CHECK ("field_availability"."record_type" in ('lead', 'event', 'client'));
--> statement-breakpoint
INSERT INTO "field_availability" ("record_type", "unavailable", "created_by", "updated_by", "archived_at")
SELECT 'lead',
  coalesce((SELECT jsonb_agg("key" ORDER BY "key") FROM jsonb_array_elements_text("combined"."unavailable") AS "key"
    WHERE "key" IN ('name', 'status', 'eventName', 'eventDate', 'guestCount', 'eventType', 'location', 'email', 'phone', 'budget', 'source', 'socialHandle', 'channel', 'salespeople', 'assignedSalespersonId', 'message', 'latestProposal', 'latestEvent', 'needsReview', 'receivedAt', 'firstRespondedAt', 'lostReason', 'createdAt', 'updatedAt')), '[]'::jsonb),
  "combined"."created_by", "combined"."updated_by", "combined"."archived_at"
FROM "field_availability" AS "combined"
WHERE "combined"."record_type" = 'event'
ON CONFLICT ("record_type") DO NOTHING;
--> statement-breakpoint
UPDATE "field_availability"
SET "unavailable" = coalesce((SELECT jsonb_agg("key" ORDER BY "key") FROM jsonb_array_elements_text("field_availability"."unavailable") AS "key"
    WHERE "key" IN ('title', 'status', 'date', 'startsAt', 'endsAt', 'client', 'venue', 'address', 'eventType', 'serviceType', 'foodServiceStyle', 'guestCount', 'staff', 'readiness', 'servingsCount', 'salespeople', 'assignedSalespersonId', 'productionLeadId', 'assistantLeadIds', 'dressCode', 'arrivalTime', 'documents', 'linkedInventory', 'eventNotes', 'paymentMethod', 'dateTbd', 'bookedAt', 'createdAt', 'updatedAt')), '[]'::jsonb),
  "updated_at" = now()
WHERE "record_type" = 'event'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements_text("field_availability"."unavailable") AS "key"
    WHERE "key" NOT IN ('title', 'status', 'date', 'startsAt', 'endsAt', 'client', 'venue', 'address', 'eventType', 'serviceType', 'foodServiceStyle', 'guestCount', 'staff', 'readiness', 'servingsCount', 'salespeople', 'assignedSalespersonId', 'productionLeadId', 'assistantLeadIds', 'dressCode', 'arrivalTime', 'documents', 'linkedInventory', 'eventNotes', 'paymentMethod', 'dateTbd', 'bookedAt', 'createdAt', 'updatedAt'));
