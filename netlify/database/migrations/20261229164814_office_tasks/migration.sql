CREATE TABLE "office_task_control" (
	"singleton" integer PRIMARY KEY,
	"primary_owner_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "office_tasks" (
	"id" serial PRIMARY KEY,
	"source_key" text NOT NULL UNIQUE,
	"title" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"assignee_id" integer NOT NULL,
	"owner_only" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"due_date" text,
	"history" jsonb DEFAULT '[]' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "office_tasks_assignee_status_idx" ON "office_tasks" ("assignee_id","status");--> statement-breakpoint
ALTER TABLE "office_task_control" ADD CONSTRAINT "office_task_control_primary_owner_id_employees_id_fkey" FOREIGN KEY ("primary_owner_id") REFERENCES "employees"("id");--> statement-breakpoint
ALTER TABLE "office_tasks" ADD CONSTRAINT "office_tasks_assignee_id_employees_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "employees"("id");--> statement-breakpoint
ALTER TABLE "office_tasks" ADD CONSTRAINT "office_tasks_created_by_employees_id_fkey" FOREIGN KEY ("created_by") REFERENCES "employees"("id");
--> statement-breakpoint
-- Bind only the unique, pre-existing verified owner identity. If ambiguous or
-- missing, leave the singleton absent so the endpoint fails closed. No roles
-- or PINs are changed. The owner ID never changes via the checklist endpoint.
INSERT INTO "office_task_control" ("singleton", "primary_owner_id")
SELECT 1, min("id") FROM "employees"
WHERE lower(btrim("name")) = 'james alston' AND lower("role") = 'owner' AND "active" = true
HAVING count(*) = 1
ON CONFLICT ("singleton") DO NOTHING;
