CREATE TABLE "voice_call_activity" (
	"call_sid" text PRIMARY KEY,
	"caller" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"carrier_status" text DEFAULT 'received' NOT NULL,
	"duration_seconds" integer,
	"route" text DEFAULT 'unknown' NOT NULL,
	"dial_status" text,
	"dial_stage" integer DEFAULT 0 NOT NULL,
	"detail_turn" integer DEFAULT -1 NOT NULL,
	"details" jsonb DEFAULT '{}' NOT NULL,
	"review_status" text DEFAULT 'unreviewed' NOT NULL,
	"review_note" text,
	"reviewed_by" integer,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "voice_call_activity_time_idx" ON "voice_call_activity" ("received_at","call_sid");