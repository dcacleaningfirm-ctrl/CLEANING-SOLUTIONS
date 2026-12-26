import type { Config, Context } from "@netlify/functions";
import { shouldSkipScheduledWork } from "../../lib/scheduled-site-guard.js";
import { and, eq, ilike, inArray, sql } from "drizzle-orm";

const campaigns = new Map([[351653, "Landlords"], [351656, "Renters"]]);
type Prospect = {
  person_id: string; campaign_id: number; became_hot_at: string; erased?: boolean;
  name?: string; company_name?: string; email?: string; phone?: string; why_hot?: string; job_title?: string; company_domain?: string; linkedin_url?: string; country?: string;
};

export default async (_req: Request, context: Context) => {
  if (shouldSkipScheduledWork(context)) return new Response(null, { status: 204 });
  const key = process.env.EXPLEE_API_KEY;
  if (!key || (process.env.CONTEXT && process.env.CONTEXT !== "production")) return;
  const { db } = await import("../../db/index.js");
  const { employees, leads, leadEvents } = await import("../../db/schema.js");

  async function importPage(rows: Prospect[], campaign: string, assignedTo: number | null) {
    if (!rows.length) return 0;
    return db.transaction(async tx => {
      let fresh = 0;
      // Serialize concurrent imports without introducing a second lead store.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('dca-explee-import'))`);
      const previous = await tx.select({ id: leads.id, ref: leads.sourceRef, raw: leads.raw })
        .from(leads).where(and(eq(leads.source, "explee"), inArray(leads.sourceRef, rows.map(r => r.person_id))));
      const byPerson = new Map(previous.map(row => [row.ref, row]));
      for (const row of rows) {
        const existing = byPerson.get(row.person_id);
        const time = Date.parse(row.became_hot_at);
        if (!Number.isFinite(time)) throw new Error("Invalid Explee lead timestamp");
        const prior = existing?.raw as { hotAt?: string } | null;
        if (prior?.hotAt && Date.parse(prior.hotAt) > time) continue;
        const raw = { ...prior, hotAt: row.became_hot_at, expleeCampaignId: row.campaign_id, projectHotSync: true, company_name: row.company_name, company_domain: row.company_domain, job_title: row.job_title, linkedin_url: row.linkedin_url, country: row.country, why_hot: row.why_hot };
        const detail = [row.company_name, row.job_title, row.company_domain, row.linkedin_url, row.country, row.why_hot].filter(Boolean).join("\n");
        let id = existing?.id;
        if (id) {
          await tx.update(leads).set({ raw, ...(row.name ? {customerName: row.name.slice(0,120)} : {}), ...(row.email ? {email:row.email} : {}), ...(row.phone ? {phone:row.phone} : {}), updatedAt: new Date() }).where(eq(leads.id,id));
        } else {
          const [created] = await tx.insert(leads).values({
            source: "explee", sourceRef: row.person_id, assignedTo, campaign, status: "new",
            customerName: (row.name || row.company_name || row.email || "Explee prospect").slice(0,120),
            phone: row.phone || null, email: row.email || null, raw,
            submittedAt: new Date(time),
            customerNotes: "Verify the service property is within 50 miles of Forest Park before outreach.\n" + detail
          }).returning({ id: leads.id });
          id = created.id;
        }
        if (!prior?.hotAt || Date.parse(prior.hotAt) < time) {
          fresh++;
          await tx.insert(leadEvents).values({ leadId: id, kind: "note", message: "Explee · " + campaign + "\n" + detail });
        }
        byPerson.set(row.person_id, { id, ref: row.person_id, raw });
      }
      return fresh;
    });
  }

  const [owner] = await db.select({ id: employees.id }).from(employees)
    .where(and(eq(employees.active,true), ilike(employees.name,"%Shacole%"))).limit(1);
  const [checkpoint] = await db.select({latest:sql<string | null>`max(case when ${leads.raw}->>'projectHotSync' = 'true' then (${leads.raw}->>'hotAt')::timestamptz end)::text`}).from(leads).where(eq(leads.source,"explee"));
  const since = checkpoint?.latest ? new Date(Date.parse(checkpoint.latest)-1000).toISOString() : null;
  const rows: Prospect[] = [];
  let offset = 0;
  for (;;) {
    const url = new URL("https://api.explee.com/public/api/v1/autogtm/hot-leads");
    url.search = new URLSearchParams({project_id:"61010",source:"agent",limit:"50",offset:String(offset)}).toString();
    if (since) url.searchParams.set("since",since);
    const response = await fetch(url,{headers:{"X-API-Key":key},redirect:"error",signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error("Explee lead feed returned HTTP "+response.status);
    const page = await response.json();
    if (!Array.isArray(page.leads) || typeof page.has_more !== "boolean") throw new Error("Invalid Explee lead feed");
    rows.push(...page.leads.filter((r:Prospect)=>!r.erased && r.person_id).map((r:Prospect)=>({...r,person_id:String(r.person_id)})));
    if (!page.has_more) break;
    if (!Number.isInteger(page.next_offset) || page.next_offset <= offset) throw new Error("Invalid Explee page offset");
    offset=page.next_offset;
  }
  // Oldest first: if interrupted, the next poll resumes from committed rows.
  rows.sort((a,b)=>Date.parse(a.became_hot_at)-Date.parse(b.became_hot_at));
  let fresh = 0;
  for (const row of rows) {
    fresh += await importPage([row],campaigns.get(row.campaign_id) || "Explee campaign "+row.campaign_id,owner?.id ?? null);
  }
  if (fresh) {
    const { alertOfficePhone } = await import("../../lib/owner-push.js");
    await alertOfficePhone(fresh + " new or updated Explee hot lead(s) are ready for review.", "leads");
  }
};

export const config: Config = { schedule: "*/10 * * * *" };
