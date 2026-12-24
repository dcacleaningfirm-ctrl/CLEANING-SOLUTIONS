CREATE TABLE "business_voice_messages" (
	"id" text PRIMARY KEY,
	"peer_phone" text NOT NULL,
	"contact_label" text,
	"source" text NOT NULL,
	"referral_source" text DEFAULT 'unknown' NOT NULL,
	"referral_evidence" text,
	"body" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_by" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "business_voice_messages_time_idx" ON "business_voice_messages" ("occurred_at","id");--> statement-breakpoint
CREATE INDEX "business_voice_messages_peer_idx" ON "business_voice_messages" ("peer_phone","occurred_at","id");