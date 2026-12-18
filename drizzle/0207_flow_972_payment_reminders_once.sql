ALTER TABLE "payment_schedule_items" ADD COLUMN "due_reminded_for" date;--> statement-breakpoint
ALTER TABLE "payment_schedule_items" ADD COLUMN "overdue_reminded_for" date;--> statement-breakpoint
UPDATE "payment_schedule_items" AS i SET "due_reminded_for" = i."due_date"
  WHERE EXISTS (SELECT 1 FROM "jobs" AS j WHERE j."idempotency_key" = 'event:payment.due:' || i."id"::text || ':' || to_char(i."due_date", 'YYYY-MM-DD'));--> statement-breakpoint
UPDATE "payment_schedule_items" AS i SET "overdue_reminded_for" = i."due_date"
  WHERE i."due_date" < (now() AT TIME ZONE 'America/New_York')::date
    OR EXISTS (SELECT 1 FROM "jobs" AS j WHERE j."idempotency_key" = 'event:payment.overdue:' || i."id"::text || ':' || to_char(i."due_date", 'YYYY-MM-DD'));
