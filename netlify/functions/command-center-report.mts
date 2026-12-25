// Proposed DCA Pro change. Not deployed; designed for commit 9de3ad2.
// No mutations, session reuse, customer directory, payment/provider IDs, or raw notes.
import { createHash, timingSafeEqual } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { asc, desc, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { leads, jobs } from "../../db/schema.js";
import { isTestLead, LEAD_SOURCE_VALUES } from "../../lib/lead-intake.js";

const headers = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
export const config: Config = {path:"/api/command-center-report",method:["GET"],rateLimit:{action:"rate_limit",aggregateBy:"domain",windowSize:60,windowLimit:20}};
// Service descriptions are free text in the database; do not export raw strings.
const safeService=(v:string|null|undefined)=>{const x=String(v||"").toLowerCase();
  if(/carpet/.test(x))return "Carpet cleaning"; if(/dryer/.test(x))return "Dryer vent";
  if(/air.?duct|duct clean/.test(x))return "Air duct cleaning"; if(/hvac|furnace|heating|air conditioning/.test(x))return "HVAC";
  if(/upholster|sofa/.test(x))return "Upholstery cleaning"; if(/mold/.test(x))return "Mold remediation";
  if(/wood|hardwood/.test(x))return "Wood floors"; if(/tile|grout/.test(x))return "Tile and grout";
  if(/move.?in|move.?out|turnover/.test(x))return "Move-in / move-out"; return "Other service";};
const safeSource=(v:string|null|undefined)=>typeof v==="string"&&LEAD_SOURCE_VALUES.includes(v)?v:"other";
export default async (req:Request,_context:Context)=>{
  if(req.method!=="GET")return respond({error:"Method not allowed"},405);
  // A hash of a unique 256-bit random secret, configured in Functions scope.
  // No billing API key, database password, employee PIN, or session cookie.
  const expected=Netlify.env.get("COMMAND_CENTER_REPORT_TOKEN_SHA256")||"";
  if(!/^[a-f0-9]{64}$/i.test(expected))return respond({error:"Reporting connection disabled"},503);
  const match=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(req.headers.get("authorization")||"");
  if(!match)return respond({error:"Unauthorized"},401);
  const digest=createHash("sha256").update(match[1],"utf8").digest();
  if(!timingSafeEqual(digest,Buffer.from(expected,"hex")))return respond({error:"Unauthorized"},401);
  try{
    // Bounded read-only projection. No emails, phones, addresses, free-form notes,
    // payment details, employee credentials, or source payloads leave DCA Pro.
    const raw=await db.select({
      id:leads.id,jobId:leads.jobId,status:leads.status,source:leads.source,
      service:leads.service,nextFollowUpAt:leads.nextFollowUpAt,lastContactedAt:leads.lastContactedAt,createdAt:leads.createdAt,
      customerName:leads.customerName,customerNotes:leads.customerNotes
    }).from(leads).where(inArray(leads.status,["new","contacted","estimate_sent"])).orderBy(asc(leads.nextFollowUpAt),desc(leads.createdAt)).limit(101);
    const activeJobs=await db.select({id:jobs.id,status:jobs.status,serviceType:jobs.serviceType,scheduledFor:jobs.scheduledFor,source:jobs.source})
      .from(jobs).where(inArray(jobs.status,["scheduled","en_route","in_progress"])).orderBy(asc(jobs.scheduledFor)).limit(101);
    const actionable=raw.filter(row=>!isTestLead(row)).slice(0,100).map(({customerName,customerNotes,...row})=>({...row,service:safeService(row.service),source:safeSource(row.source)}));
    return respond({schema:1,generatedAt:new Date().toISOString(),limits:{leads:100,jobs:100,leadsTruncated:raw.length>100,jobsTruncated:activeJobs.length>100},leads:actionable,jobs:activeJobs.slice(0,100).map(row=>({...row,serviceType:safeService(row.serviceType),source:safeSource(row.source)}))});
  }catch(_err){return respond({error:"Reporting data unavailable"},503)}
};
