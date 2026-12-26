import type { Context } from "@netlify/functions";
import { shouldSkipScheduledWork } from "../../lib/scheduled-site-guard.js";
import { and, asc, eq, gte, ne, sql } from "drizzle-orm";
import { settings, payload, deliver } from "../../lib/ceo-hero.mjs";

export const config = { schedule: "*/5 * * * *" };

export default async function (_req: Request, context: Context) {
  if (shouldSkipScheduledWork(context)) return new Response(null, { status: 204 });
  const cfg = settings(process.env);
  if (!cfg) return;
  const { db } = await import("../../db/index.js");
  const { jobs, customers, jobEvents } = await import("../../db/schema.js");
  // A provider can acknowledge HTTP delivery before checking the shared secret.
  // Replay only the explicitly selected test job, preserving its original receipt.
  const replay = cfg.mode === "test" && process.env.CEO_HERO_REPLAY_TEST_JOB_ID === String(cfg.testId);
  const replayEligible = sql`exists (select 1 from job_events e where e.job_id = ${jobs.id}
      and e.kind = 'ceo_hero_received') and not exists
      (select 1 from job_events e where e.job_id = ${jobs.id}
       and e.kind in ('ceo_hero_test_replay_received', 'ceo_hero_test_replay_attempted'))`;
  const eligible = and(eq(jobs.status, "completed"), gte(jobs.completedAt, cfg.since),
    cfg.mode === "test" ? eq(jobs.id, cfg.testId) : ne(jobs.id, cfg.testId),
    replay ? replayEligible : sql`not exists (select 1 from job_events e where e.job_id = ${jobs.id}
      and (e.kind in ('ceo_hero_received', 'ceo_hero_skipped')
        or (e.kind = 'ceo_hero_retry' and e.created_at > now() - interval '30 minutes')))`);
  const candidates = await db.select({ id: jobs.id }).from(jobs).where(eligible).orderBy(asc(jobs.completedAt)).limit(8);
  for (const candidate of candidates) {
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(167838, ${candidate.id})`);
      const [row] = await tx.select({ job: jobs, customer: customers }).from(jobs)
        .innerJoin(customers, eq(jobs.customerId, customers.id))
        .where(and(eq(jobs.id, candidate.id), eligible)).limit(1);
      if (!row) return;
      const body = payload(cfg, row.job, row.customer);
      let kind = "ceo_hero_skipped";
      if (body) {
        let received = false;
        try { received = await deliver(cfg, body); } catch { /* Retry without logging private request data. */ }
        if (replay) {
          kind = received ? "ceo_hero_test_replay_received" : "ceo_hero_test_replay_attempted";
        } else {
          kind = received ? "ceo_hero_received" : "ceo_hero_retry";
        }
      }
      await tx.insert(jobEvents).values({ jobId: candidate.id, kind,
        message: `CEO Hero ${cfg.mode}: ${kind} (dca-job-${candidate.id}-complete)` });
    });
  }
}
