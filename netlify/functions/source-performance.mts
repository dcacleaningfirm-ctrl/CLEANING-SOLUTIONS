import type { Config, Context } from "@netlify/functions";
import { eq, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { employees, jobs, leads, payments, voiceCallActivity } from "../../db/schema.js";
import { can, readSessionCookie } from "../../lib/manager-session.js";
import { genuineLeadSql } from "../../lib/lead-test.js";
import { acquisitionBaseLabelSql, verifiedGoogleVoiceRefSql, verifiedGoogleVoiceSourceSql, reviewedCallEvidenceSql, reviewedCallSourceSql } from "../../lib/lead-acquisition.js";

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
  const verifiedVoiceRef = verifiedGoogleVoiceRefSql;
  const verifiedVoiceSource = verifiedGoogleVoiceSourceSql;
  const sourceKey = sql<string>`coalesce(confirmed_call_sources.confirmed_source,${acquisitionBaseLabelSql},case
    when ${leads.source} = 'erik_marketing' then 'Erik Marketing'
    when ${leads.sourceRef} like 'meta:%' or ${leads.source} = 'meta_lead_ads' then 'Facebook / Instagram Lead Ads'
    when ${leads.sourceRef} like 'sms:%' or ${leads.source} = 'customer_sms' then 'Customer text reply'
    when ${leads.source} = 'website' and lower(coalesce(nullif(${leads.raw}->'attribution'->>'utm_source',''), ${leads.raw}->>'utm_source')) = 'square' then 'square'
    when ${leads.source} = 'phone' then coalesce(nullif(${leads.raw}->'attribution'->>'utm_source', ''), 'Phone call — ad source unconfirmed')
    else coalesce(nullif(${leads.raw}->'attribution'->>'utm_source', ''), nullif(${leads.source}, ''), 'unknown') end)`;
  // Resolve at most one source per real lead before the revenue join. If two
  // reviewed signed claims conflict, do not choose one by ordering or multiply
  // cash/bookings. This uses a grouped CTE rather than nested per-row lookups.
  const confirmedCallSources=sql`select ${leads.id} as lead_id,
    case when count(distinct ${reviewedCallSourceSql})=1 then min(${reviewedCallSourceSql}) else 'unknown — conflicting attribution' end as confirmed_source
    from leads join voice_call_activity on (
      (${leads.source}='phone' and lower(${leads.sourceRef})=lower(${voiceCallActivity.callSid})) or
      (${leads.source} in ('phone','manual') and ${leads.jobId} is not null and ${leads.jobId}=${voiceCallActivity.linkedJobId})
    ) where (${reviewedCallEvidenceSql}) group by ${leads.id}`;
  const campaignKey = sql<string>`coalesce(nullif(${leads.raw}->'attribution'->>'utm_campaign', ''), nullif(${leads.campaign}, ''), nullif(${leads.promotionCode}, ''), 'unattributed')`;
  // Deduplicate receipts before joining attribution; multiple leads for a job
  // must never multiply the job's revenue. Conflicting job sources remain unknown.
  const receipts = sql`with candidate_receipts as (
      select *,case when nullif(trim(provider_ref),'') is null then 'row:'||id::text
        else (case when provider in ('clover','clover_invoice') then 'clover' else provider end)||':'||trim(provider_ref) end as receipt_key
      from payments where status='paid' and created_at <= now() at time zone 'UTC'
    ), consistent_receipts as (
      select receipt_key from candidate_receipts group by receipt_key
      having count(distinct job_id)=1 and count(distinct customer_id)=1 and count(distinct amount_cents)=1
    )
    select distinct on (c.receipt_key) c.job_id,c.amount_cents,c.created_at,c.id,c.provider,c.note
    from candidate_receipts c join consistent_receipts k on k.receipt_key=c.receipt_key
    order by c.receipt_key,c.id`;
  // A confirmed acquisition call linked to an existing booking is actual
  // inquiry evidence even when the office never created a separate lead row.
  // Do not invent a lead or duplicate one already assigned to this booking.
  // One job can be assigned to at most one such signed call (unique index).
  const standaloneCalls = sql`select null::integer as id, linked_job_id as job_id, call_sid as source_ref, 'phone' as source,
      (received_at at time zone 'UTC') as submitted_at, ${reviewedCallSourceSql} as acquisition
    from voice_call_activity where (${reviewedCallEvidenceSql}) and linked_job_id is not null
      and exists (select 1 from jobs j where j.id=linked_job_id and j.source in ('phone','manual') and j.status not in ('cancelled','payment_pending'))
      and not exists (select 1 from leads l where l.job_id=linked_job_id or (l.source='phone' and lower(l.source_ref)=lower(call_sid)))`;
  function aggregate(key: typeof sourceKey, excludeUnattributed=false) {
    return db.select({
      key:sql<string>`key`, leads:sql<number>`sum(lead_count)::int`, bookings:sql<number>`sum(booking_count)::int`,
      revenueCents:sql<number>`coalesce(sum(revenue_cents),0)::int`
    }).from(sql`(
      with confirmed_call_sources as (${confirmedCallSources}), matching as (select id, job_id, source_ref, source, ${key} as key from leads left join confirmed_call_sources on confirmed_call_sources.lead_id=leads.id where submitted_at >= ${since} and submitted_at <= now() at time zone 'UTC' and (${genuineLeadSql})
        ${excludeUnattributed?sql``:sql`union all select id,job_id,source_ref,source,acquisition as key from (${standaloneCalls}) signed where submitted_at >= ${since} and submitted_at<=now() at time zone 'UTC'`}),
      unique_leads as (select case when count(distinct key)=1 then min(key) else 'unknown — conflicting attribution' end as key
        from matching group by case when nullif(trim(source_ref),'') is null then 'lead:'||id::text else source||':'||trim(source_ref) end),
      lead_counts as (select key,count(*) as n from unique_leads group by key),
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
    ), confirmed_call_sources as (${confirmedCallSources}), lead_rows as (
      select id,job_id,source_ref,source,submitted_at,${sourceKey} as source_key from leads left join confirmed_call_sources on confirmed_call_sources.lead_id=leads.id where submitted_at<=now() at time zone 'UTC' and (${genuineLeadSql})
      union all select id,job_id,source_ref,source,submitted_at,acquisition as source_key from (${standaloneCalls}) signed where submitted_at<=now() at time zone 'UTC'
    ), test_only_jobs as (
      select job_id from leads where job_id is not null group by job_id
      having not bool_or(${genuineLeadSql})
    ), attributed as (
      select job_id,case when count(distinct source_key)=1 then min(source_key) else 'unknown — conflicting attribution' end as source_key
      from lead_rows where job_id is not null group by job_id
    ), unique_receipts as (${receipts}), running as (
      select job_id,created_at,sum(amount_cents) over(partition by job_id order by created_at,id) as collected,
        sum(amount_cents) over(partition by job_id) as net,
        sum(case when amount_cents<0 or (provider='clover' and (note like 'Customer paid invoice balance through the secure Clover payment link. Reference %' or note like 'Staff card payment verified through Clover. Reference %')) then amount_cents else 0 end) over(partition by job_id) as confirmed_capture_net
      from unique_receipts
    ), milestones as (
      select j.id,j.created_at,j.completed_at,j.status,j.price_cents,coalesce(a.source_key,case when j.source='chatgpt' then 'ChatGPT' when j.source='phone' then 'Phone call — ad source unconfirmed' when j.source='website' then 'Website — ad source unconfirmed' else nullif(j.source,'') end,'unknown') as source_key,
        min(r.created_at) filter(where r.collected >= ceil(j.price_cents*0.20)) as deposit_at,
        coalesce(max(r.net),0) as net, coalesce(max(r.confirmed_capture_net),0) as confirmed_capture_net
      from jobs j left join running r on r.job_id=j.id left join attributed a on a.job_id=j.id
      where j.status not in ('cancelled','payment_pending')
        and not exists (select 1 from test_only_jobs t where t.job_id=j.id) group by j.id,a.source_key
    )
    select source_key,'request' as stage from (
      select case when count(distinct source_key)=1 then min(source_key) else 'unknown — conflicting attribution' end as source_key,
        min(submitted_at) as submitted_at
      from lead_rows group by case when nullif(trim(source_ref),'') is null then 'lead:'||id::text else source||':'||trim(source_ref) end
    ) unique_leads,boundaries where submitted_at between start_at and end_at
    union all select source_key,'booking' from milestones,boundaries where created_at between start_at and end_at
    union all select source_key,'deposit' from milestones,boundaries where price_cents>0 and net>=ceil(price_cents*0.20) and deposit_at between start_at and end_at
    union all select source_key,'complete' from milestones,boundaries where price_cents>0 and status='completed' and net>=price_cents and completed_at between start_at and end_at
    union all select source_key,'capture-complete' from milestones,boundaries where price_cents>0 and status='completed' and net>=price_cents and confirmed_capture_net>=price_cents and completed_at between start_at and end_at
  ) weekly_events`).groupBy(sql`source_key`).orderBy(sql`source_key`);
  // Keep measurement independent of the revenue ledger: a page view/tel tap
  // is not a lead, customer, job or conversion. Calls are signed provider
  // arrivals only, not all Google Voice calls or proof they came from an ad.
  // A failed/missing measurement table must not hide the existing scorecard.
  const funnelQuery = db.select({
    source: sql<string>`source`,
    paidArrivals: sql<number>`count(*) filter (where kind='paid_arrival')::int`,
    phoneTaps: sql<number>`count(*) filter (where kind='phone_tap')::int`,
    incomingCalls: sql<number>`count(*) filter (where kind='verified_incoming_call')::int`
  }).from(sql`source_funnel_events`)
    .where(sql`recorded_at between
      (date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York') and now()`)
    .groupBy(sql`source`).orderBy(sql`source`);
  const funnel = Promise.resolve().then(async () => ({
    available: true,
    weekly: await funnelQuery
  })).catch(() => ({ available: false, weekly: [] }));
  const voiceEvidence = db.select({
    source: verifiedVoiceSource,
    calls: sql<number>`count(distinct ${leads.sourceRef})::int`
  }).from(leads)
    .where(sql`(${genuineLeadSql}) and ${verifiedVoiceRef} and ${leads.submittedAt} between
      (date_trunc('week',now() at time zone 'America/New_York') at time zone 'America/New_York' at time zone 'UTC') and now() at time zone 'UTC'`)
    .groupBy(sql`1`).orderBy(sql`1`);
  const [sources, campaignRows, weekly, funnelEvidence, googleVoiceCalls] = await Promise.all([aggregate(sourceKey), aggregate(campaignKey,true), weeklyQuery, funnel,voiceEvidence]);

  return json({
    periodDays: PERIOD_DAYS,
    since: since.toISOString(),
    sources,
    weekly,
    funnelEvidence,
    googleVoiceCalls,
    coverage:{payments:"recorded ledger provisional; conflicting receipt identities excluded; legacy/manual capture evidence incomplete",spend:"unavailable",calls:"incomplete",verifiedCapture:"strictly recorded confirmed capture rows only (secure-link and staff); not a fresh provider reconciliation"},
    campaigns: campaignRows
  });
};

export const config: Config = {
  path: "/api/source-performance",
  method: "GET"
};
