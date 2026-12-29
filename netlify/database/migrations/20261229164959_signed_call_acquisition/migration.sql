ALTER TABLE "voice_call_activity" ADD COLUMN "linked_job_id" integer;--> statement-breakpoint
ALTER TABLE "voice_call_activity" ADD COLUMN "acquisition_source" text;--> statement-breakpoint
ALTER TABLE "voice_call_activity" ADD COLUMN "acquisition_evidence_kind" text;--> statement-breakpoint
ALTER TABLE "voice_call_activity" ADD COLUMN "acquisition_evidence_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_call_activity_linked_job_unique" ON "voice_call_activity" ("linked_job_id");--> statement-breakpoint
ALTER TABLE "voice_call_activity" ADD CONSTRAINT "voice_call_activity_linked_job_id_jobs_id_fkey" FOREIGN KEY ("linked_job_id") REFERENCES "jobs"("id") ON DELETE SET NULL;