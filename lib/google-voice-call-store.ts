import { eq, sql } from "drizzle-orm";
import type { db as productionDb } from "../db/index.js";
import { customers,jobs,leads,leadEvents } from "../db/schema.js";
import type { DraftLead } from "./lead-intake.js";
import { GV_CALL_FORM,matchesOfficeCustomer,readOfficeCall } from "./google-voice-call.js";

// Call identity is independent of source. The same displayed caller/minute can
// never be filed twice, even concurrently. Do not assign the customer by phone;
// this path never inserts, updates or syncs a customer or job.
export async function storeOfficeCall(db:typeof productionDb, call:ReturnType<typeof readOfficeCall>, draft:DraftLead,
    body:Record<string,unknown>,customerId:number|null,jobId:number|null,employeeId:number) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${call.sourceRef}))`);
    const [prior] = await tx.select({id:leads.id}).from(leads).where(eq(leads.sourceRef,call.sourceRef)).limit(1);
    if (prior) return {duplicate:prior.id};
    let linkedStatus = "new";
    if (customerId) {
      const [customer] = await tx.select({name:customers.name,phone:customers.phone,altPhone:customers.altPhone})
        .from(customers).where(eq(customers.id,customerId)).limit(1);
      if (!customer || !matchesOfficeCustomer(customer,body.customerName,call.phone))
        return {error:"Customer ID, caller name and phone must all match. Do not assign a shared phone number without confirming identity."};
    }
    if (jobId) {
      // One existing inquiry must not turn into a second booking or a
      // second attribution claim. Only unlinked, already-known phone jobs.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"gv-office-job:" + jobId}))`);
      const [job] = await tx.select({id:jobs.id,customerId:jobs.customerId,source:jobs.source,status:jobs.status,createdAt:jobs.createdAt})
        .from(jobs).where(eq(jobs.id,jobId)).limit(1);
      const [linked] = await tx.select({id:leads.id}).from(leads).where(eq(leads.jobId,jobId)).limit(1);
      if (!job || job.customerId !== customerId || !["phone","manual"].includes(job.source || "") ||
          !job.createdAt || job.createdAt.getTime() < Math.floor(call.callAt.getTime()/60000)*60000 || linked ||
          ["cancelled","payment_pending"].includes(job.status))
        return {error:"The job must be an unlinked office phone/manual job for this verified customer, created on or after the call. Existing linked jobs should use their original lead."};
      linkedStatus = job.status === "completed" ? "completed" : "scheduled";
    }
    const [row] = await tx.insert(leads).values({
      customerId,jobId,source:"phone",sourceRef:call.sourceRef,formName:GV_CALL_FORM,
      status:linkedStatus,customerName:draft.customerName || call.phone,phone:call.phone,email:draft.email,
      address:draft.address,city:draft.city,state:draft.state,zip:draft.zip,service:draft.service,
      promotionCode:draft.promotionCode,subtotalCents:draft.subtotalCents || 0,totalCents:draft.totalCents || 0,
      requestedDate:draft.requestedDate,requestedTime:draft.requestedTime,customerNotes:draft.customerNotes,
      raw:{googleVoiceCall:call.raw},submittedAt:call.callAt,updatedAt:new Date()
    }).returning({id:leads.id});
    await tx.insert(leadEvents).values({leadId:row.id,employeeId,kind:"note",
      message:"Office checked the incoming Google Voice service inquiry; acquisition source recorded from evidence only."});
    return {id:row.id};
  });
}
