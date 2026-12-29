import {and,eq,or,sql} from "drizzle-orm";
import type {db as productionDb} from "../db/index.js";
import {customers,jobs,leads,voiceCallActivity as calls} from "../db/schema.js";
import {isTestLead} from "./lead-test.js";
import {matchesOfficeCustomer,officePhone,readOfficeCallSource} from "./google-voice-call.js";

// Only attaches evidence to an existing signed carrier row; never inserts a
// customer, inquiry, booking, payment or notification. The phone number is
// necessary but not sufficient: office must independently check identity,
// service scope and whether this is the actual acquisition call.
export async function linkReviewedSignedCall(db:typeof productionDb,sid:string,body:Record<string,unknown>,employeeId:number) {
  const fail=(error:string,status=409)=>({error,status});
  if(body.inquiryChecked!==true || body.identityChecked!==true || typeof body.customerName!=="string" || !body.customerName.trim())
    return fail("Confirm this was a genuine service inquiry and independently verify the customer's name, phone and booking.",400);
  let evidence:ReturnType<typeof readOfficeCallSource>;
  try{evidence=readOfficeCallSource({googleVoiceSource:body.acquisitionSource,googleVoiceEvidenceKind:body.acquisitionEvidenceKind,googleVoiceEvidenceRef:body.acquisitionEvidenceRef});}
  catch(e){return fail(e instanceof Error?e.message:"Check source evidence.",400);}
  const jobInput=body.jobId;
  const requestedJobId=(jobInput===undefined || jobInput===null || jobInput==="") ? null : Number(jobInput);
  if(requestedJobId!==null && (!Number.isSafeInteger(requestedJobId)||requestedJobId<1))return fail("Use an existing job ID, or leave it blank for a signed call with an existing request.",400);
  return db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"signed-call:"+sid}))`);
    const [call]=await tx.select().from(calls).where(eq(calls.callSid,sid)).for("update");
    if(!call)return fail("Signed call not found.",404);
    if(["test","not_inquiry"].includes(call.reviewStatus)) return fail("Test and non-inquiry calls cannot receive acquisition credit.");
    const phone=officePhone(call.caller);
    if(!phone)return fail("Caller ID is unavailable. Do not link from this call record alone.");
    const normalized=(column:typeof customers.phone|typeof customers.altPhone|typeof leads.phone)=>sql`(${column} ~ '^[+0-9 ().-]+$' and regexp_replace(${column},'[^0-9]','','g') in (${phone},${"1"+phone}))`;
    const matchedCustomers=await tx.select({id:customers.id,name:customers.name,phone:customers.phone,altPhone:customers.altPhone}).from(customers).where(or(normalized(customers.phone),normalized(customers.altPhone))).limit(2);
    if(matchedCustomers.length!==1 || !matchesOfficeCustomer(matchedCustomers[0],body.customerName,call.caller))return fail("There must be one existing customer matching the independently verified name and caller number. Resolve shared or missing contact records first.");
    const customer=matchedCustomers[0];
    const direct=await tx.select().from(leads).where(and(eq(leads.source,"phone"),sql`lower(${leads.sourceRef})=lower(${sid})`)).limit(2);
    if(direct.length>1 || direct.some(l=>isTestLead(l)||l.customerId!==customer.id||officePhone(l.phone)!==phone))return fail("The signed call has conflicting or test inquiry records. Review them before assigning a source.");
    const directLead=direct[0]||null;
    const jobId=requestedJobId||call.linkedJobId||directLead?.jobId||null;
    if(call.linkedJobId && jobId!==call.linkedJobId || directLead?.jobId && jobId!==directLead.jobId)return fail("This call already belongs to another job. Review the existing link rather than moving it.");
    if(!jobId && !directLead)return fail("Enter the confirmed existing job ID. The call is not linked to a request yet; this action never creates one.",400);
    if(jobId){
      // Cross-call lock prevents two attempts by the same caller competing to
      // claim the same booking as an acquisition. The DB unique index is a
      // second guard; the original distinct carrier arrivals stay intact.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"signed-acquisition-job:"+jobId}))`);
      const [job]=await tx.select().from(jobs).where(eq(jobs.id,jobId)).for("update");
      if(!job || job.customerId!==customer.id || !["phone","manual"].includes(job.source) || ["cancelled","payment_pending"].includes(job.status) || !job.createdAt || job.createdAt.getTime()<call.receivedAt.getTime()-60000)
        return fail("Choose a real phone/manual appointment for this verified customer created on or after the call; cancelled/payment-pending jobs are excluded.");
      const [otherCall]=await tx.select({sid:calls.callSid}).from(calls).where(and(eq(calls.linkedJobId,jobId),sql`${calls.callSid} <> ${sid}`)).limit(1);
      if(otherCall)return fail("Another signed call already claims this booking. Keep separate call attempts; do not credit this booking twice.");
      const jobLeads=await tx.select().from(leads).where(eq(leads.jobId,jobId)).limit(2);
      if(jobLeads.length>1 || jobLeads.some(l=>isTestLead(l) || l.customerId!==customer.id || officePhone(l.phone)!==phone || !["phone","manual"].includes(l.source) || /^gv-office:/.test(l.sourceRef||"") || (/^CA[a-f0-9]{32}$/i.test(l.sourceRef||"") && l.sourceRef?.toLowerCase()!==sid.toLowerCase())))
        return fail("This booking already has different, ambiguous or test inquiry evidence. Resolve that original request first.");
      if(directLead && (!directLead.jobId || (jobLeads.length && jobLeads[0].id!==directLead.id)))return fail("The original signed request is not linked to this job. Use its existing conversion workflow first; no duplicate lead or booking is created here.");
      // A different live request for the same household may be the actual
      // original inquiry. Refuse to count a second acquisition until the
      // office confirms whether the existing request belongs to the job.
      if(!jobLeads.length){
        const recent=await tx.select().from(leads).where(and(sql`${leads.jobId} is null`,or(eq(leads.customerId,customer.id),normalized(leads.phone)),sql`${leads.status} in ('new','contacted','estimate_sent')`,sql`${leads.submittedAt} >= ${new Date(call.receivedAt.getTime()-86400000)}`)).limit(20);
        if(recent.some(l=>!isTestLead(l)))return fail("An active request for this caller already exists. Review and link the original request rather than claiming a second inquiry.");
      }
    }
    if(call.linkedJobId===jobId && call.acquisitionSource===evidence.source && call.acquisitionEvidenceKind===evidence.evidenceKind && call.acquisitionEvidenceRef===evidence.evidenceRef && call.reviewStatus==="reviewed")return {ok:true,alreadyLinked:true,jobId,leadId:directLead?.id||null};
    await tx.update(calls).set({linkedJobId:jobId,acquisitionSource:evidence.source,acquisitionEvidenceKind:evidence.evidenceKind,acquisitionEvidenceRef:evidence.evidenceRef,reviewStatus:"reviewed",reviewedBy:employeeId,reviewedAt:new Date()}).where(eq(calls.callSid,sid));
    return {ok:true,jobId,leadId:directLead?.id||null};
  });
}
