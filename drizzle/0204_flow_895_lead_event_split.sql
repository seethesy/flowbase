-- FLOW-895: a lead and its event become two linked records. Leads get their
-- own table (the sales statuses and the proposals); events keep the job and
-- use Pending, Preparation, Finished and Canceled. Every row of today's
-- `events` becomes a lead, an event or a linked pair:
--   * Inquiry to Negotiation, or Lost, with no event-side rows: a lead with the
--     same id, and no event.
--   * Inquiry to Negotiation, or Lost, with event-side rows: a lead (new id)
--     and the event, Canceled, keeping those rows.
--   * Closing, Closed, Finished: the event keeps its id (Pending, Preparation,
--     Finished) and gets a lead at Closing, Closed or Closed.
--   * Closing or later (Lost included) with no proposal and no lead details:
--     the event only; no lead is invented.
--   * Internal events: events only (Closed, Finished, Lost become Preparation,
--     Finished, Canceled). One that still has (archived) proposals keeps them on
--     an archived lead.
-- The rows of the retired `leads` table were copied onto events by migration
-- 0099; they are folded into the new leads and the old rows go.
DROP TRIGGER "leads_read_only" ON "leads";
--> statement-breakpoint
DROP FUNCTION "flow_375_leads_read_only"();
--> statement-breakpoint
DROP TRIGGER "events_sync_proposals" ON "events";
--> statement-breakpoint
DROP FUNCTION "events_sync_proposals"();
--> statement-breakpoint
DROP TRIGGER "proposals_follow_event" ON "proposals";
--> statement-breakpoint
DROP FUNCTION "proposals_follow_event"();
--> statement-breakpoint
DROP TRIGGER "lead_warning_dismissals_follow_event" ON "events";
--> statement-breakpoint
DROP FUNCTION "lead_warning_dismissals_follow_event"();
--> statement-breakpoint
CREATE TABLE "lead_salespeople" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"lead_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_salespeople" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lead_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"lead_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"manual" boolean DEFAULT true NOT NULL,
	CONSTRAINT "lead_status_history_from_status_check" CHECK ("lead_status_history"."from_status" in ('inquiry', 'pitching', 'p_creation', 'p_sent', 'negotiation', 'closing', 'closed', 'lost')),
	CONSTRAINT "lead_status_history_to_status_check" CHECK ("lead_status_history"."to_status" in ('inquiry', 'pitching', 'p_creation', 'p_sent', 'negotiation', 'closing', 'closed', 'lost'))
);
--> statement-breakpoint
ALTER TABLE "lead_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "event_status_history" DROP CONSTRAINT "event_status_history_from_status_check";--> statement-breakpoint
ALTER TABLE "event_status_history" DROP CONSTRAINT "event_status_history_to_status_check";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_status_check";--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_channel_check";--> statement-breakpoint
ALTER TABLE "lead_duplicates" DROP CONSTRAINT "lead_duplicates_lead_id_events_id_fk";
--> statement-breakpoint
ALTER TABLE "lead_duplicates" DROP CONSTRAINT "lead_duplicates_matched_lead_id_events_id_fk";
--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_converted_client_id_clients_id_fk";
--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_converted_event_id_events_id_fk";
--> statement-breakpoint
ALTER TABLE "proposals" DROP CONSTRAINT "proposals_event_id_events_id_fk";
--> statement-breakpoint
DROP INDEX "leads_email_idx";--> statement-breakpoint
DROP INDEX "proposals_event_idx";--> statement-breakpoint
DROP INDEX "proposals_active_event_idx";--> statement-breakpoint
DROP INDEX "lead_warning_dismissals_live_idx";--> statement-breakpoint
DROP INDEX "events_lead_idx";--> statement-breakpoint
-- What each record becomes. `kind` is 'lead' (a lead with the record's id; the
-- events row goes), 'event' (the events row only) or 'pair' (the events row and
-- a lead with `lead_id`). `split_at` is when a pair first reached Closing: what
-- was logged before it belongs to the lead.
CREATE TEMP TABLE "split_events" AS
SELECT e."id" AS "event_id", e."status" AS "old_status", e."internal",
  e."lead_id" AS "retired_lead_id",
  EXISTS (SELECT 1 FROM "proposals" p WHERE p."event_id" = e."id") AS "has_proposals",
  -- Lead details: it came in as a lead, or carries something only a lead has.
  -- A contact that only repeats one of the client's contacts (as migration 0099
  -- filled it for events that never were leads, and as an import wrote it) is
  -- not a lead detail. On a record that came from an import, what the importer
  -- itself wrote on every row (its source and row key, the file it came from
  -- and the sheet's notes as the message) is not one either.
  (e."channel" IN ('collector', 'webhook', 'manual')
    OR e."lead_id" IS NOT NULL
    OR e."purchased"
    OR (e."channel" <> 'import' AND (btrim(e."source") <> '' OR btrim(e."source_lead_id") <> '' OR btrim(e."source_lead_url") <> ''
      OR btrim(e."message") <> '' OR e."raw_payload" IS NOT NULL))
    OR btrim(e."budget") <> '' OR btrim(e."social_handle") <> ''
    OR e."notes" IS NOT NULL
    OR e."merged_into_event_id" IS NOT NULL
    OR EXISTS (SELECT 1 FROM "events" m WHERE m."merged_into_event_id" = e."id")
    OR (btrim(e."contact_email") <> '' AND NOT EXISTS (SELECT 1 FROM "client_contacts" k
      WHERE k."client_id" = e."client_id" AND lower(btrim(k."email")) = lower(btrim(e."contact_email"))))
    OR (e."contact_phone_digits" <> '' AND NOT EXISTS (SELECT 1 FROM "client_contacts" k
      WHERE k."client_id" = e."client_id" AND k."phone_digits" = e."contact_phone_digits"))
    OR (btrim(e."contact_name") <> '' AND lower(btrim(e."contact_name")) <> lower(btrim(COALESCE(c."name", '')))
      AND NOT EXISTS (SELECT 1 FROM "client_contacts" k
        WHERE k."client_id" = e."client_id" AND lower(btrim(k."name")) = lower(btrim(e."contact_name"))))
  ) AS "has_lead_fields",
  false AS "has_event_rows",
  NULL::text AS "kind", NULL::uuid AS "lead_id", NULL::timestamptz AS "split_at"
FROM "events" e
LEFT JOIN "clients" c ON c."id" = e."client_id";
--> statement-breakpoint
CREATE UNIQUE INDEX "split_events_event_idx" ON "split_events" ("event_id");
--> statement-breakpoint
-- Event-side rows: anything in a table that points at the event, other than
-- what moves to the lead (status history, salespeople, proposals, duplicates)
-- and what a lead has no use for or its proposal carries a copy of (areas, card
-- choices, drinks, linked inventory and the holds and needs worked out from
-- them). A record with such rows keeps its events row.
DO $$
DECLARE fk record;
BEGIN
  FOR fk IN
    SELECT n.nspname AS schema_name, cl.relname AS table_name, a.attname AS column_name
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.events'::regclass
      AND cl.relname NOT IN ('events', 'leads', 'proposals', 'lead_duplicates', 'event_status_history',
        'event_salespeople', 'event_areas', 'event_card_choices', 'event_drinks', 'event_inventory_links',
        'event_requirements', 'event_bar_tiers', 'consumable_allocations', 'reservations', 'reservation_conflicts')
  LOOP
    EXECUTE format(
      'UPDATE "split_events" s SET "has_event_rows" = true WHERE NOT s."has_event_rows" AND EXISTS (SELECT 1 FROM %I.%I t WHERE t.%I = s."event_id")',
      fk.schema_name, fk.table_name, fk.column_name);
  END LOOP;
END $$;
--> statement-breakpoint
-- So do the rows that hold the event's id without a foreign key: its readiness
-- questions and answers, its pay exceptions and the stock it used.
UPDATE "split_events" s SET "has_event_rows" = true
WHERE NOT s."has_event_rows"
  AND (EXISTS (SELECT 1 FROM "readiness_questions" t WHERE t."event_id" = s."event_id")
    OR EXISTS (SELECT 1 FROM "readiness_responses" t WHERE t."event_id" = s."event_id")
    OR EXISTS (SELECT 1 FROM "staff_pay_exceptions" t WHERE t."event_id" = s."event_id")
    OR EXISTS (SELECT 1 FROM "stock_movements" t WHERE t."link_type" = 'event' AND t."link_id" = s."event_id"));
--> statement-breakpoint
-- Drinks and linked inventory entered on the record count as event-side rows
-- too, unless its proposal's current version is a structured document: that
-- document carries its own copy, which fills the event when one is made. A
-- hold counts unless such a document lists its item at the hold's quantity:
-- only then can the proposal make it again, so a hold entered by hand keeps
-- the event. A kit's part holds follow the kit's hold.
UPDATE "split_events" s SET "has_event_rows" = true
WHERE NOT s."has_event_rows"
  AND (EXISTS (
      SELECT 1 FROM "reservations" r
      WHERE r."event_id" = s."event_id" AND r."archived_at" IS NULL AND r."status" <> 'released'
        AND r."kit_reservation_id" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "proposals" p
          JOIN "proposal_versions" v ON v."id" = p."current_version_id"
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v."document" -> 'rentals') = 'array'
            THEN v."document" -> 'rentals' ELSE '[]'::jsonb END) AS line(value)
          WHERE p."event_id" = s."event_id" AND p."archived_at" IS NULL
            AND line.value ->> 'itemId' = r."item_id"::text
            AND CASE WHEN jsonb_typeof(line.value -> 'quantity') = 'number'
              THEN (line.value ->> 'quantity')::numeric = r."quantity" ELSE false END))
    OR (NOT EXISTS (
        SELECT 1 FROM "proposals" p JOIN "proposal_versions" v ON v."id" = p."current_version_id"
        WHERE p."event_id" = s."event_id" AND p."archived_at" IS NULL AND v."document" IS NOT NULL)
      AND (EXISTS (SELECT 1 FROM "event_inventory_links" l WHERE l."event_id" = s."event_id" AND l."archived_at" IS NULL)
        OR EXISTS (
          SELECT 1 FROM "event_drinks" d, jsonb_each(d."value") kv
          WHERE d."event_id" = s."event_id" AND d."archived_at" IS NULL
            AND jsonb_typeof(kv.value) = 'array' AND jsonb_array_length(kv.value) > 0))));
--> statement-breakpoint
-- What was entered in the event's own fields (its Notes card, staffing notes,
-- time note, dress code, service details, payment method, arrival time,
-- production lead, poster, the Marketing switch) has no place on a lead, so a
-- record holding any of it keeps its events row as well. The Notes of a record
-- that came from an import are the sheet's notes, which its lead takes as its
-- own notes (below), so they keep no events row.
UPDATE "split_events" s SET "has_event_rows" = true
FROM "events" e
WHERE e."id" = s."event_id" AND NOT s."has_event_rows"
  AND ((e."event_notes" IS NOT NULL AND NOT (e."channel" = 'import' AND e."notes" IS NULL))
    OR btrim(e."staffing_notes") <> '' OR btrim(e."time_note") <> ''
    OR btrim(e."dress_code") <> '' OR btrim(e."service_type") <> '' OR btrim(e."food_service_style") <> ''
    OR e."servings_count" IS NOT NULL OR e."payment_method" IS NOT NULL OR e."arrives_at" IS NOT NULL
    OR e."production_lead_id" IS NOT NULL OR e."poster_attachment_id" IS NOT NULL OR e."marketing" IS TRUE);
--> statement-breakpoint
UPDATE "split_events" SET "kind" = CASE
  WHEN "internal" THEN CASE WHEN "has_proposals" THEN 'pair' ELSE 'event' END
  WHEN NOT "has_proposals" AND NOT "has_lead_fields" AND "old_status" IN ('closing', 'closed', 'finished', 'lost') THEN 'event'
  WHEN "old_status" IN ('closing', 'closed', 'finished') THEN 'pair'
  WHEN "has_event_rows" THEN 'pair'
  ELSE 'lead' END;
--> statement-breakpoint
-- A lead that keeps its kind keeps its id. A pair's lead is new: it takes the
-- id of the retired lead its event was made from when that id is free (one
-- event per retired lead: the one it was converted into, else the earliest),
-- else a new id.
UPDATE "split_events" SET "lead_id" = "event_id" WHERE "kind" = 'lead';
--> statement-breakpoint
UPDATE "split_events" s SET "lead_id" = x."retired_id"
FROM (
  SELECT e."id" AS "event_id", r."id" AS "retired_id",
    row_number() OVER (PARTITION BY r."id"
      ORDER BY (r."converted_event_id" = e."id") DESC NULLS LAST, (e."archived_at" IS NULL) DESC, e."created_at", e."id") AS "n"
  FROM "events" e
  JOIN "leads" r ON r."id" = e."lead_id"
  JOIN "split_events" k ON k."event_id" = e."id" AND k."kind" = 'pair'
  WHERE NOT EXISTS (SELECT 1 FROM "events" o WHERE o."id" = r."id")
) x
WHERE x."event_id" = s."event_id" AND x."n" = 1;
--> statement-breakpoint
UPDATE "split_events" SET "lead_id" = gen_random_uuid() WHERE "kind" = 'pair' AND "lead_id" IS NULL;
--> statement-breakpoint
UPDATE "split_events" s SET "split_at" = CASE
  WHEN s."internal" THEN '-infinity'::timestamptz
  ELSE COALESCE(
    (SELECT min(h."created_at") FROM "event_status_history" h
      WHERE h."event_id" = s."event_id" AND h."to_status" IN ('closing', 'closed', 'finished')),
    CASE WHEN s."old_status" IN ('closing', 'closed', 'finished')
      THEN (SELECT e."created_at" FROM "events" e WHERE e."id" = s."event_id")
      ELSE 'infinity'::timestamptz END)
  END
WHERE s."kind" = 'pair';
--> statement-breakpoint
-- The retired leads rows go (events carry their details since migration 0099)
-- and the table takes its new shape.
UPDATE "events" SET "lead_id" = NULL WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
DELETE FROM "leads";
--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "channel" SET DEFAULT 'manual';--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "source" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "status" SET DEFAULT 'preparation';--> statement-breakpoint
ALTER TABLE "lead_warning_dismissals" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "company" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "start_time" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "end_time" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "poc_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "budget" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "social_handle" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "budget_cents";--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "converted_client_id";--> statement-breakpoint
ALTER TABLE "leads" DROP COLUMN "converted_event_id";--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_channel_check" CHECK ("leads"."channel" in ('collector', 'webhook', 'manual', 'import', 'app'));--> statement-breakpoint
-- The leads. A record with no date yet has no event date or times; an Internal
-- type reads as none (a lead is a client event). A Finished record's lead is
-- Closed. An internal event's lead only keeps its archived proposals, so it is
-- archived too. The lead of a record that came from an import takes the sheet's
-- notes (the record's Notes) as its notes, where the importer writes them.
INSERT INTO "leads" ("id", "created_at", "updated_at", "created_by", "updated_by", "archived_at",
  "received_at", "channel", "source", "source_lead_id", "source_lead_url", "purchased",
  "name", "email", "phone", "phone_digits",
  "event_name", "event_type", "event_date", "start_time", "end_time", "guest_count", "location",
  "venue_id", "poc_contact_id", "budget", "message", "social_handle", "notes", "raw_payload",
  "status", "lost_reason", "first_responded_at", "assigned_salesperson_id", "client_id", "event_id",
  "merged_at", "merged_by")
SELECT s."lead_id", e."created_at", e."updated_at", e."created_by", e."updated_by",
  CASE WHEN s."internal" THEN COALESCE(e."archived_at", now()) ELSE e."archived_at" END,
  e."received_at", e."channel", e."source", e."source_lead_id", e."source_lead_url", e."purchased",
  e."contact_name", e."contact_email", e."contact_phone", e."contact_phone_digits",
  e."title", CASE WHEN lower(btrim(e."event_type")) = 'internal' THEN '' ELSE e."event_type" END,
  CASE WHEN e."date_tbd" THEN NULL ELSE (e."starts_at" AT TIME ZONE 'America/New_York')::date END,
  CASE WHEN e."date_tbd" THEN NULL ELSE to_char(e."starts_at" AT TIME ZONE 'America/New_York', 'HH24:MI') END,
  CASE WHEN e."date_tbd" OR e."ends_at" IS NULL THEN NULL ELSE to_char(e."ends_at" AT TIME ZONE 'America/New_York', 'HH24:MI') END,
  e."guest_count", e."address", e."venue_id", e."poc_contact_id", e."budget", e."message", e."social_handle",
  COALESCE(e."notes", CASE WHEN e."channel" = 'import' THEN e."event_notes" END), e."raw_payload",
  CASE WHEN s."old_status" = 'finished' THEN 'closed' ELSE s."old_status" END,
  e."lost_reason", e."first_responded_at", e."assigned_salesperson_id", e."client_id",
  CASE WHEN s."kind" = 'pair' THEN s."event_id" END,
  e."merged_at", e."merged_by"
FROM "split_events" s
JOIN "events" e ON e."id" = s."event_id"
WHERE s."kind" IN ('lead', 'pair');
--> statement-breakpoint
-- A merged-away lead points at the lead it was merged into.
UPDATE "leads" l SET "merged_into_lead_id" = k."lead_id"
FROM "split_events" s
JOIN "events" e ON e."id" = s."event_id"
JOIN "split_events" k ON k."event_id" = e."merged_into_event_id"
WHERE l."id" = s."lead_id" AND k."lead_id" IS NOT NULL AND k."lead_id" <> l."id";
--> statement-breakpoint
INSERT INTO "lead_salespeople" ("created_at", "updated_at", "created_by", "updated_by", "lead_id", "user_id", "position")
SELECT p."created_at", p."updated_at", p."created_by", p."updated_by", s."lead_id", p."user_id", p."position"
FROM "event_salespeople" p
JOIN "split_events" s ON s."event_id" = p."event_id"
WHERE s."lead_id" IS NOT NULL;
--> statement-breakpoint
-- A lead whose salesperson was only ever written through the column.
INSERT INTO "lead_salespeople" ("lead_id", "user_id", "position", "created_by", "updated_by")
SELECT l."id", l."assigned_salesperson_id", 0, l."updated_by", l."updated_by"
FROM "leads" l
WHERE l."assigned_salesperson_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "lead_salespeople" p WHERE p."lead_id" = l."id");
--> statement-breakpoint
-- The lead's status history: every change among the lead statuses, the moves to
-- Closing and Closed included (the lead keeps its own copy). Finished is the
-- event's: a move out of it reads as a move out of Closed.
INSERT INTO "lead_status_history" ("created_at", "updated_at", "created_by", "updated_by", "archived_at",
  "lead_id", "from_status", "to_status", "reason", "manual")
SELECT h."created_at", h."updated_at", h."created_by", h."updated_by", h."archived_at", s."lead_id",
  CASE WHEN h."from_status" = 'finished' THEN 'closed' ELSE h."from_status" END,
  h."to_status", h."reason", h."manual"
FROM "event_status_history" h
JOIN "split_events" s ON s."event_id" = h."event_id"
WHERE s."lead_id" IS NOT NULL AND NOT s."internal" AND h."to_status" <> 'finished'
  AND (CASE WHEN h."from_status" = 'finished' THEN 'closed' ELSE h."from_status" END) IS DISTINCT FROM h."to_status";
--> statement-breakpoint
-- A lead with no history gets its starting row.
INSERT INTO "lead_status_history" ("created_at", "updated_at", "created_by", "updated_by", "lead_id", "from_status", "to_status", "reason", "manual")
SELECT l."created_at", l."created_at", l."created_by", l."created_by", l."id", NULL, l."status", '', false
FROM "leads" l
WHERE NOT EXISTS (SELECT 1 FROM "lead_status_history" h WHERE h."lead_id" = l."id");
--> statement-breakpoint
-- Proposals belong to the lead.
UPDATE "proposals" p SET "lead_id" = s."lead_id"
FROM "split_events" s WHERE s."event_id" = p."event_id";
--> statement-breakpoint
-- Possible duplicates are between leads. A match on a record that is now only
-- an event goes.
DELETE FROM "lead_duplicates" d
USING "split_events" s
WHERE s."lead_id" IS NULL AND (d."lead_id" = s."event_id" OR d."matched_lead_id" = s."event_id");
--> statement-breakpoint
UPDATE "lead_duplicates" d SET "lead_id" = s."lead_id"
FROM "split_events" s WHERE s."event_id" = d."lead_id" AND s."lead_id" <> d."lead_id";
--> statement-breakpoint
UPDATE "lead_duplicates" d SET "matched_lead_id" = s."lead_id"
FROM "split_events" s WHERE s."event_id" = d."matched_lead_id" AND s."lead_id" <> d."matched_lead_id";
--> statement-breakpoint
UPDATE "lead_warning_dismissals" w SET "lead_id" = s."lead_id"
FROM "split_events" s WHERE s."event_id" = w."event_id";
--> statement-breakpoint
DELETE FROM "lead_warning_dismissals" WHERE "lead_id" IS NULL;
--> statement-breakpoint
-- The communication log: what was logged while the record was a lead (before a
-- pair first reached Closing) is the lead's, with its follow-up tasks. Every
-- task of a record that is now only a lead is the lead's.
UPDATE "communications" c SET "lead_id" = s."lead_id", "event_id" = NULL
FROM "split_events" s
WHERE c."event_id" = s."event_id" AND s."lead_id" IS NOT NULL
  AND (s."kind" = 'lead' OR c."occurred_at" < s."split_at");
--> statement-breakpoint
UPDATE "tasks" t SET "lead_id" = s."lead_id", "event_id" = NULL
FROM "split_events" s
WHERE t."event_id" = s."event_id" AND s."lead_id" IS NOT NULL
  AND (s."kind" = 'lead' OR t."id" IN (
    SELECT c."follow_up_task_id" FROM "communications" c
    WHERE c."lead_id" = s."lead_id" AND c."follow_up_task_id" IS NOT NULL));
--> statement-breakpoint
-- History. Rows written through the lead routes follow the lead (or, on a
-- record that is now only an event, become the event's). The record's own rows
-- are the lead's for a record that is now only a lead, and for a pair up to the
-- moment it first reached Closing.
UPDATE "audit_log" a SET "entity_id" = s."lead_id"
FROM "split_events" s
WHERE a."entity_type" = 'lead' AND a."entity_id" = s."event_id" AND s."lead_id" IS NOT NULL AND s."lead_id" <> s."event_id";
--> statement-breakpoint
UPDATE "audit_log" a SET "entity_type" = 'event'
FROM "split_events" s
WHERE a."entity_type" = 'lead' AND a."entity_id" = s."event_id" AND s."lead_id" IS NULL;
--> statement-breakpoint
UPDATE "audit_log" a SET "entity_type" = 'lead', "entity_id" = s."lead_id"
FROM "split_events" s
WHERE a."entity_type" = 'event' AND a."entity_id" = s."event_id" AND s."lead_id" IS NOT NULL
  AND (s."kind" = 'lead' OR a."created_at" < s."split_at");
--> statement-breakpoint
UPDATE "activity_sessions" a SET "record_type" = 'lead', "record_id" = s."lead_id"
FROM "split_events" s
WHERE a."record_type" = 'event' AND a."record_id" = s."event_id" AND s."lead_id" IS NOT NULL
  AND (s."kind" = 'lead' OR a."started_at" < s."split_at");
--> statement-breakpoint
-- Files: a record that is now only a lead keeps all of its files; a pair's
-- proposal files go to the lead and the rest stay with the event.
UPDATE "attachments" a SET "record_type" = 'lead', "record_id" = s."lead_id"
FROM "split_events" s
WHERE a."record_type" = 'event' AND a."record_id" = s."event_id" AND s."lead_id" IS NOT NULL
  AND (s."kind" = 'lead' OR a."doc_type" = 'proposal');
--> statement-breakpoint
UPDATE "deletions" d SET "entity_type" = 'lead'
FROM "split_events" s
WHERE d."entity_type" = 'event' AND d."entity_id" = s."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
UPDATE "notifications" n SET "link" = '/leads/' || s."event_id"::text
FROM "split_events" s
WHERE s."kind" = 'lead' AND n."link" = '/events/' || s."event_id"::text;
--> statement-breakpoint
-- The events that stay. Their status history keeps the moves from Closing on,
-- in the event's words; the moves among the lead statuses are the lead's.
DELETE FROM "event_status_history" h
USING "split_events" s
WHERE s."event_id" = h."event_id"
  AND (s."kind" = 'lead' OR h."to_status" NOT IN ('closing', 'closed', 'finished', 'lost'));
--> statement-breakpoint
UPDATE "event_status_history" SET
  "from_status" = CASE "from_status" WHEN 'closing' THEN 'pending' WHEN 'closed' THEN 'preparation'
    WHEN 'finished' THEN 'finished' WHEN 'lost' THEN 'canceled' ELSE NULL END,
  "to_status" = CASE "to_status" WHEN 'closing' THEN 'pending' WHEN 'closed' THEN 'preparation'
    WHEN 'finished' THEN 'finished' ELSE 'canceled' END;
--> statement-breakpoint
UPDATE "events" e SET
  "status" = CASE
    WHEN s."old_status" = 'finished' THEN 'finished'
    WHEN s."old_status" = 'closed' THEN 'preparation'
    WHEN s."internal" AND s."old_status" <> 'lost' THEN 'preparation'
    WHEN s."old_status" = 'closing' THEN 'pending'
    ELSE 'canceled' END,
  "lead_id" = CASE WHEN s."kind" = 'pair' THEN s."lead_id" END,
  "merged_into_event_id" = NULL
FROM "split_events" s
WHERE s."event_id" = e."id" AND s."kind" IN ('event', 'pair');
--> statement-breakpoint
-- A record that is now only an event has no lead to show its message (the
-- sheet's notes of an imported row): where the event has no Notes of its own,
-- the message becomes its Notes, one paragraph per line.
UPDATE "events" e SET "event_notes" = jsonb_build_object('type', 'doc', 'content', (
  SELECT jsonb_agg(
    CASE WHEN part.line = '' THEN jsonb_build_object('type', 'paragraph')
      ELSE jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', part.line))) END
    ORDER BY part.n)
  FROM regexp_split_to_table(btrim(e."message", E' \t\r\n'), E'\r?\n') WITH ORDINALITY AS part(line, n)))
FROM "split_events" s
WHERE s."event_id" = e."id" AND s."kind" = 'event' AND e."event_notes" IS NULL AND btrim(e."message", E' \t\r\n') <> '';
--> statement-breakpoint
-- An event whose history doesn't end at its status (no rows, or its last move
-- was among the lead statuses) gets the row that brings it there.
INSERT INTO "event_status_history" ("event_id", "from_status", "to_status", "reason", "manual")
SELECT e."id",
  (SELECT h."to_status" FROM "event_status_history" h WHERE h."event_id" = e."id" ORDER BY h."created_at" DESC, h."id" DESC LIMIT 1),
  e."status", '', false
FROM "events" e
JOIN "split_events" s ON s."event_id" = e."id" AND s."kind" IN ('event', 'pair')
WHERE (SELECT h."to_status" FROM "event_status_history" h WHERE h."event_id" = e."id" ORDER BY h."created_at" DESC, h."id" DESC LIMIT 1)
  IS DISTINCT FROM e."status";
--> statement-breakpoint
-- The records that are now only leads leave events, with the rows a lead has no
-- use for.
UPDATE "events" e SET "merged_into_event_id" = NULL
FROM "split_events" s WHERE s."event_id" = e."id" AND s."kind" = 'lead' AND e."merged_into_event_id" IS NOT NULL;
--> statement-breakpoint
DELETE FROM "google_calendar_event_links" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_salespeople" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_areas" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_card_choices" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_drinks" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_inventory_links" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_requirements" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "event_bar_tiers" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "consumable_allocations" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "reservation_conflicts" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
UPDATE "reservations" x SET "kit_reservation_id" = NULL
FROM "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead' AND x."kit_reservation_id" IS NOT NULL;
--> statement-breakpoint
DELETE FROM "reservations" x USING "split_events" s WHERE s."event_id" = x."event_id" AND s."kind" = 'lead';
--> statement-breakpoint
DELETE FROM "events" e USING "split_events" s WHERE s."event_id" = e."id" AND s."kind" = 'lead';
--> statement-breakpoint
DROP TABLE "split_events";
--> statement-breakpoint
ALTER TABLE "lead_warning_dismissals" ALTER COLUMN "lead_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ALTER COLUMN "lead_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_salespeople" ADD CONSTRAINT "lead_salespeople_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_status_history" ADD CONSTRAINT "lead_status_history_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_salespeople_lead_user_idx" ON "lead_salespeople" USING btree ("lead_id","user_id");--> statement-breakpoint
CREATE INDEX "lead_salespeople_user_idx" ON "lead_salespeople" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "lead_status_history_lead_idx" ON "lead_status_history" USING btree ("lead_id");--> statement-breakpoint
ALTER TABLE "lead_duplicates" ADD CONSTRAINT "lead_duplicates_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_duplicates" ADD CONSTRAINT "lead_duplicates_matched_lead_id_leads_id_fk" FOREIGN KEY ("matched_lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_client_idx" ON "leads" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_event_idx" ON "leads" USING btree ("event_id") WHERE "leads"."event_id" is not null;--> statement-breakpoint
CREATE INDEX "leads_event_name_trgm_idx" ON "leads" USING gin ("event_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "proposals_lead_idx" ON "proposals" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proposals_active_lead_idx" ON "proposals" USING btree ("lead_id") WHERE "proposals"."active" and "proposals"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "tasks_lead_idx" ON "tasks" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_warning_dismissals_live_idx" ON "lead_warning_dismissals" USING btree ("lead_id","warning","cause") WHERE "lead_warning_dismissals"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "events_lead_idx" ON "events" USING btree ("lead_id") WHERE "events"."lead_id" is not null;--> statement-breakpoint
ALTER TABLE "lead_warning_dismissals" DROP COLUMN "event_id";--> statement-breakpoint
ALTER TABLE "proposals" DROP COLUMN "event_id";--> statement-breakpoint
ALTER TABLE "event_status_history" ADD CONSTRAINT "event_status_history_from_status_check" CHECK ("event_status_history"."from_status" in ('pending', 'preparation', 'finished', 'canceled'));--> statement-breakpoint
ALTER TABLE "event_status_history" ADD CONSTRAINT "event_status_history_to_status_check" CHECK ("event_status_history"."to_status" in ('pending', 'preparation', 'finished', 'canceled'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_status_check" CHECK ("events"."status" in ('pending', 'preparation', 'finished', 'canceled'));--> statement-breakpoint
-- A proposal's client and salesperson are its lead's: a proposal always takes
-- them from its lead, and a change on the lead is copied to its proposals.
CREATE FUNCTION "proposals_follow_lead"() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  SELECT l."client_id", l."assigned_salesperson_id"
    INTO NEW."client_id", NEW."assigned_salesperson_id"
    FROM "leads" AS l WHERE l."id" = NEW."lead_id";
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "proposals_follow_lead" BEFORE INSERT OR UPDATE OF "lead_id", "client_id", "assigned_salesperson_id" ON "proposals"
	FOR EACH ROW EXECUTE FUNCTION "proposals_follow_lead"();
--> statement-breakpoint
CREATE FUNCTION "leads_sync_proposals"() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE "proposals"
    SET "client_id" = NEW."client_id", "assigned_salesperson_id" = NEW."assigned_salesperson_id"
    WHERE "lead_id" = NEW."id";
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "leads_sync_proposals" AFTER UPDATE OF "client_id", "assigned_salesperson_id" ON "leads"
	FOR EACH ROW
	WHEN (OLD."client_id" IS DISTINCT FROM NEW."client_id" OR OLD."assigned_salesperson_id" IS DISTINCT FROM NEW."assigned_salesperson_id")
	EXECUTE FUNCTION "leads_sync_proposals"();
--> statement-breakpoint
-- A lead written only through assigned_salesperson_id (an import, a seed, a
-- test fixture) keeps its list in step: the list becomes that one person, or
-- empty. A list the app wrote first is left alone.
CREATE FUNCTION "leads_sync_salespeople"() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
DECLARE first_id uuid;
BEGIN
  SELECT s."user_id" INTO first_id FROM "lead_salespeople" AS s
    WHERE s."lead_id" = NEW."id" ORDER BY s."position", s."created_at", s."id" LIMIT 1;
  IF NEW."assigned_salesperson_id" IS NULL THEN
    DELETE FROM "lead_salespeople" WHERE "lead_id" = NEW."id";
  ELSIF first_id IS DISTINCT FROM NEW."assigned_salesperson_id" THEN
    DELETE FROM "lead_salespeople" WHERE "lead_id" = NEW."id";
    INSERT INTO "lead_salespeople" ("lead_id", "user_id", "position", "created_by", "updated_by")
      VALUES (NEW."id", NEW."assigned_salesperson_id", 0, NEW."updated_by", NEW."updated_by");
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "leads_sync_salespeople" AFTER INSERT OR UPDATE OF "assigned_salesperson_id" ON "leads"
	FOR EACH ROW EXECUTE FUNCTION "leads_sync_salespeople"();
--> statement-breakpoint
-- A dismissed Needs review cause comes back if it goes away and is true again:
-- whenever a lead's date or contact changes, by any path, the dismissal of a
-- cause that is no longer true is archived.
CREATE FUNCTION "lead_warning_dismissals_follow_lead"() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE "lead_warning_dismissals"
  SET "archived_at" = now(), "updated_at" = now()
  WHERE "lead_id" = NEW."id"
    AND "archived_at" IS NULL
    AND "warning" = 'needs_review'
    AND (("cause" = 'no_date' AND NEW."event_date" IS NOT NULL)
      OR ("cause" = 'no_contact' AND (btrim(NEW."email") <> '' OR btrim(NEW."phone") <> '')));
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "lead_warning_dismissals_follow_lead" AFTER UPDATE OF "event_date", "email", "phone" ON "leads"
	FOR EACH ROW EXECUTE FUNCTION "lead_warning_dismissals_follow_lead"();
