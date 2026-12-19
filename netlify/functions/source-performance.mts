import type { Config, Context } from "@netlify/functions";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { employees, jobs, leads, payments } from "../../db/schema.js";
import { can, readSessionCookie } from "../../lib/manager-session.js";

const PERIOD_DAYS = 90;

function json(data: unknown, init: ResponseInit = {}) {
  return Response.json(data, {
    ...init,
    headers: { "cache-control": "no-store", ...(init.headers || {}) }
  });
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "GET") return json({ error: "Method not allowed" }, { status: 405 });

  const session = await readSessionCookie(req);
  if (!session) return json({ error: "Not authenticated" }, { status: 401 });

  const [account] = await db
    .select({ role: employees.role, active: employees.active, mustChangePin: employees.mustChangePin })
    .from(employees)
    .where(eq(employees.id, session.employeeId))
    .limit(1);

  if (!account?.active) return json({ error: "Not authenticated" }, { status: 401 });
  if (account.mustChangePin || !can(account.role, "reports")) {
    return json({ error: "Your role does not have access to revenue reporting." }, { status: 403 });
  }

  const since = new Date(Date.now() - PERIOD_DAYS * 86400000);
  const sourceKey = sql<string>`case
    when ${leads.source} = 'erik_marketing' then 'Erik Marketing'
    when ${leads.sourceRef} like 'meta:%' or ${leads.source} = 'meta_lead_ads' then 'Facebook / Instagram Lead Ads'
    when ${leads.sourceRef} like 'sms:%' or ${leads.source} = 'customer_sms' then 'Customer text reply'
    when ${leads.source} = 'chatgpt'
      or lower(${leads.raw}->'attribution'->>'utm_source') in ('chatgpt', 'chatgpt.com') then 'ChatGPT'
    when ${leads.source} = 'phone' then coalesce(nullif(${leads.raw}->'attribution'->>'utm_source', ''), 'Phone call — ad source unconfirmed')
    else coalesce(nullif(${leads.raw}->'attribution'->>'utm_source', ''), nullif(${leads.source}, ''), 'unknown') end`;
  const campaignKey = sql<string>`coalesce(nullif(${leads.raw}->'attribution'->>'utm_campaign', ''), nullif(${leads.campaign}, ''), nullif(${leads.promotionCode}, ''), 'unattributed')`;
  const revenue = sql<number>`cast(coalesce(sum(case when ${payments.status} = 'paid' then ${payments.amountCents} else 0 end), 0) as int)`;
  const leadCount = sql<number>`cast(count(distinct ${leads.id}) as int)`;
  const bookingCount = sql<number>`cast(count(distinct ${leads.jobId}) filter (where ${leads.jobId} is not null) as int)`;

  const base = db
    .select({ key: sourceKey, leads: leadCount, bookings: bookingCount, revenueCents: revenue })
    .from(leads)
    .leftJoin(jobs, eq(leads.jobId, jobs.id))
    .leftJoin(payments, eq(payments.jobId, jobs.id))
    .where(gte(leads.submittedAt, since))
    .groupBy(sourceKey)
    .orderBy(sql`${revenue} desc`, sql`${leadCount} desc`)
    .limit(12);

  const campaigns = db
    .select({ key: campaignKey, leads: leadCount, bookings: bookingCount, revenueCents: revenue })
    .from(leads)
    .leftJoin(jobs, eq(leads.jobId, jobs.id))
    .leftJoin(payments, eq(payments.jobId, jobs.id))
    .where(and(gte(leads.submittedAt, since), sql`${campaignKey} <> 'unattributed'`))
    .groupBy(campaignKey)
    .orderBy(sql`${revenue} desc`, sql`${leadCount} desc`)
    .limit(12);

  // Event dates are UTC timestamps in storage. Count each job once per milestone.
  const weeklyQuery = db.select({
    key: sql<string>`source_key`, requests: sql<number>`count(*) filter (where stage = 'request')::int`,
    deposits: sql<number>`count(*) filter (where stage = 'deposit')::int`,
    completedPaid: sql<number>`count(*) filter (where stage = 'complete')::int`
  }).from(sql`(
    with boundaries as (
      select date_trunc('week', now() at time zone 'America/New_York')
        at time zone 'America/New_York' at time zone 'UTC' as start_at
    ), attributed as (
      select distinct on (job_id) job_id, ${sourceKey} as source_key
      from leads where job_id is not null order by job_id, submitted_at, id
    ), receipts as (
      select job_id, created_at, sum(amount_cents) over
        (partition by job_id order by created_at, id) as collected
      from payments where status = 'paid'
    ), milestones as (
      select j.id, coalesce(a.source_key, j.source, 'unknown') as source_key,
        min(r.created_at) filter (where r.collected >= ceil(j.price_cents * 0.20)) as deposit_at,
        case when j.status = 'completed' and j.completed_at is not null and max(r.collected) >= j.price_cents
          then greatest(j.completed_at, min(r.created_at) filter (where r.collected >= j.price_cents)) end as complete_at
      from jobs j join receipts r on r.job_id = j.id left join attributed a on a.job_id = j.id
      where j.price_cents > 0 group by j.id, a.source_key
    )
    select ${sourceKey} as source_key, 'request' as stage from leads, boundaries
      where submitted_at >= start_at and (job_id is not null or requested_date is not null)
    union all select source_key, 'deposit' from milestones, boundaries where deposit_at >= start_at
    union all select source_key, 'complete' from milestones, boundaries where complete_at >= start_at
  ) weekly_events`).groupBy(sql`source_key`).orderBy(sql`source_key`);
  const [sources, campaignRows, weekly] = await Promise.all([base, campaigns, weeklyQuery]);

  return json({
    periodDays: PERIOD_DAYS,
    since: since.toISOString(),
    sources,
    weekly,
    campaigns: campaignRows
  });
};

export const config: Config = {
  path: "/api/source-performance",
  method: "GET"
};
