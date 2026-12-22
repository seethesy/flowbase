-- FLOW-991: proposals need no approval. Every request still waiting for one is
-- closed as withdrawn, and nobody is told. Decided requests keep their record.
UPDATE "approval_requests" SET "status" = 'withdrawn', "decided_at" = now(), "updated_at" = now()
WHERE "subject_type" = 'proposal_version' AND "status" = 'pending';--> statement-breakpoint
-- "Proposal approved" leaves the notification choices: sent ones read as
-- "Approval decided", and nobody's choices or the urgent list name it.
UPDATE "notifications" SET "type" = 'approval_decided' WHERE "type" = 'proposal_approved';--> statement-breakpoint
DELETE FROM "notification_preferences" WHERE "type" = 'proposal_approved';--> statement-breakpoint
UPDATE "settings" SET "value" = jsonb_set("value", '{urgentNotificationTypes}', ("value"->'urgentNotificationTypes') - 'proposal_approved')
WHERE "key" = 'defaults' AND jsonb_typeof("value"->'urgentNotificationTypes') = 'array' AND "value"->'urgentNotificationTypes' ? 'proposal_approved';
