import type { Config, Context } from "@netlify/functions";
import { eq, sql } from "drizzle-orm";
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
  // Deduplicate receipts before joining attribution; multiple leads for a job
  // must never multiply the job's revenue. Conflicting job sources remain unknown.
  const receipts = sql`select distinct on (case when nullif(trim(provider_ref),'') is null then 'row:'||id::text else provider||':'||provider_ref end)
      job_id, amount_cents, created_at, id, provider, note
    from payments where status='paid' and created_at <= now() at time zone 'UTC'
    order by (case when nullif(trim(provider_ref),'') is null then 'row:'||id::text else provider||':'||provider_ref end), id`;
  function aggregate(key: typeof sourceKey, excludeUnattributed=false) {
    return db.select({
      key:sql<string>`key`, leads:sql<number>`sum(lead_count)::int`, bookings:sql<number>`sum(booking_count)::int`,
      revenueCents:sql<number>`coalesce(sum(revenue_cents),0)::int`
    }).from(sql`(
      with matching as (select id, job_id, source_ref, source, ${key} as key from leads where submitted_at >= ${since} and submitted_at <= now() at time zone 'UTC'),
      lead_counts as (select key, count(distinct case when nullif(trim(source_ref),'') is null then 'lead:'||id::text else source||':'||source_ref end) as n from matching group by key),
      attributed as (select job_id, case when count(distinct key)=1 then min(key) else 'unknown — conflicting attribution' end as key
        from matching where job_id is not null group by job_id),
      job_balances as (select job_id,sum(amount_cents) as net from (${receipts}) unique_receipts group by job_id)
      select key,n as lead_count,0 as booking_count,0 as revenue_cents from lead_counts
      union all select a.key,0,1,coalesce(b.net,0) from attributed a join jobs j on j.id=a.job_id and j.status not in ('cancelled','payment_pending')
        left join job_balances b on b.job_id=a.job_id
    ) source_rows`)
      .where(excludeUnattributed?sql`key <> 'unattributed'`:undefined)
      .groupBy(sql`key`).orderBy(sql`sum(revenue_cents) desc`,sql`sum(lead_count) desc`).limit(12);
  }

  // Week and eligibility are explicit. Only recorded ledger activity is
  // exposed here: historical/manual card rows are not provider-verified.
  const weeklyQuery = db.select({
    key: sql<string>`source_key`, requests: sql<number>`count(*) filter (where stage = 'request')::int`,
    bookings: sql<number>`count(*) filter (where stage='booking')::int`,
    deposits: sql<number>`count(*) filter (where stage = 'deposit')::int`,
    completedPaid: sql<number>`count(*) filter (where stage = 'complete')::int`,
    confirmedCapturePaid: sql<number>`count(*) filter (where stage='capture-complete')::int`
  }).from(sql`(
    with boundaries as (
      select date_trunc('week', now() at time zone 'America/New_York')
        at time zone 'America/New_York' at time zone 'UTC' as start_at, now() at time zone 'UTC' as end_at
    ), lead_rows as (
      select id,job_id,source_ref,source,submitted_at,${sourceKey} as source_key from leads where submitted_at<=now() at time zone 'UTC'
    ), attributed as (
      select job_id,case when count(distinct source_key)=1 then min(source_key) else 'unknown — conflicting attribution' end as source_key
      from lead_rows where job_id is not null group by job_id
    ), unique_receipts as (${receipts}), running as (
      select job_id,created_at,sum(amount_cents) over(partition by job_id order by created_at,id) as collected,
        sum(amount_cents) over(partition by job_id) as net,
        sum(case when amount_cents<0 or (provider='clover' and note like 'Customer paid invoice balance through the secure Clover payment link. Reference %') then amount_cents else 0 end) over(partition by job_id) as confirmed_capture_net
      from unique_receipts
    ), milestones as (
      select j.id,j.created_at,j.completed_at,j.status,j.price_cents,coalesce(a.source_key,case when j.source='phone' then 'Phone call — ad source unconfirmed' when j.source='website' then 'Website — ad source unconfirmed' else nullif(j.source,'') end,'unknown') as source_key,
        min(r.created_at) filter(where r.collected >= ceil(j.price_cents*0.20)) as deposit_at,
        coalesce(max(r.net),0) as net, coalesce(max(r.confirmed_capture_net),0) as confirmed_capture_net
      from jobs j left join running r on r.job_id=j.id left join attributed a on a.job_id=j.id
      where j.status not in ('cancelled','payment_pending') group by j.id,a.source_key
    )
    select source_key,'request' as stage from (
      select distinct on(case when nullif(trim(source_ref),'') is null then 'lead:'||id::text else source||':'||source_ref end) source_key,submitted_at
      from lead_rows order by (case when nullif(trim(source_ref),'') is null then 'lead:'||id::text else source||':'||source_ref end),id
    ) unique_leads,boundaries where submitted_at between start_at and end_at
    union all select source_key,'booking' from milestones,boundaries where created_at between start_at and end_at
    union all select source_key,'deposit' from milestones,boundaries where price_cents>0 and net>=ceil(price_cents*0.20) and deposit_at between start_at and end_at
    union all select source_key,'complete' from milestones,boundaries where price_cents>0 and status='completed' and net>=price_cents and completed_at between start_at and end_at
    union all select source_key,'capture-complete' from milestones,boundaries where price_cents>0 and status='completed' and net>=price_cents and confirmed_capture_net>=price_cents and completed_at between start_at and end_at
  ) weekly_events`).groupBy(sql`source_key`).orderBy(sql`source_key`);
  const [sources, campaignRows, weekly] = await Promise.all([aggregate(sourceKey), aggregate(campaignKey,true), weeklyQuery]);

  return json({
    periodDays: PERIOD_DAYS,
    since: since.toISOString(),
    sources,
    weekly,
    coverage:{payments:"recorded ledger provisional; legacy/manual capture evidence incomplete",spend:"unavailable",calls:"incomplete",verifiedCapture:"confirmed secure-link capture rows only; not a fresh provider reconciliation"},
    campaigns: campaignRows
  });
};

export const config: Config = {
  path: "/api/source-performance",
  method: "GET"
};
