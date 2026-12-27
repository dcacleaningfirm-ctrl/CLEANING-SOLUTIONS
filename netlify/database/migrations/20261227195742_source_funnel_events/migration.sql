CREATE TABLE "source_funnel_events" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "source_funnel_events_recorded_at_idx" ON "source_funnel_events" ("recorded_at");