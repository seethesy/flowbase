-- FLOW-1082: Task Claimed, Open BEO Offline, Order Pickup, Staff Unavailable for a
-- Shift, Urgent Production Alert and Account Email Changed leave the choices.
-- Notices already sent stay in the bell.
DELETE FROM "notification_preferences"
WHERE "type" IN ('account_email_changed', 'task_claimed', 'offline_reminder', 'pickup_assigned', 'availability_conflict', 'production_urgent');--> statement-breakpoint
UPDATE "settings" SET "value" = jsonb_set("value", '{urgentNotificationTypes}', ("value"->'urgentNotificationTypes')
  - ARRAY['account_email_changed', 'task_claimed', 'offline_reminder', 'pickup_assigned', 'availability_conflict', 'production_urgent'])
WHERE "key" = 'defaults' AND jsonb_typeof("value"->'urgentNotificationTypes') = 'array'
  AND "value"->'urgentNotificationTypes' ?| ARRAY['account_email_changed', 'task_claimed', 'offline_reminder', 'pickup_assigned', 'availability_conflict', 'production_urgent'];--> statement-breakpoint
-- An urgent alert still waiting to go out goes out as an ordinary one.
UPDATE "jobs" SET "type" = 'event:production.alert_raised'
WHERE "type" = 'event:production.urgent_raised' AND "status" IN ('pending', 'running');
