-- FLOW-926: one count row per clip sent to the speech-to-text engine; never the audio or the transcript.
CREATE TABLE "transcription_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"seconds" integer NOT NULL,
	"engine" text NOT NULL,
	"ok" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transcription_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "transcription_usage_user_created_idx" ON "transcription_usage" USING btree ("user_id","created_at");