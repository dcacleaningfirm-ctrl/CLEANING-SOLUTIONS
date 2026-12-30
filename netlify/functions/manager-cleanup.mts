import type { Config, Context } from "@netlify/functions";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  campaignEvents,
  campaignRecipients,
  customers,
  employees,
  intakeFailures,
  jobEvents,
  jobItems,
  jobs,
  leadEvents,
  leads,
  marketingConsentEvents,
  marketingContacts,
  marketingSuppressions,
  notifications,
  payments,
  serviceNoteEvents,
  serviceNotes
} from "../../db/schema.js";
import { propertyPhotosEnabled, removeLeadPropertyPhotos } from "../../lib/property-photos.js";
import { isOwner, readSessionCookie } from "../../lib/manager-session.js";

const CONFIRMATION = "DELETE TEST DATA";
class ProtectedPaymentHistory extends Error {}
const CLOVER_HISTORY = ["clover", "clover_invoice", "clover_refund"];
// Share the exact per-job lock taken by every card/manual collection and
// refund reconciliation; never delete a durable replay reservation.
async function lockPaymentJob(tx:any, jobId:number) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"invoice-payment:" + jobId}))`);
}
async function assertNoProtectedPaymentHistory(tx:any, jobId:number) {
  const [processor] = await tx.select({id:payments.id}).from(payments)
    .where(and(eq(payments.jobId,jobId),inArray(payments.provider,CLOVER_HISTORY))).limit(1);
  const [reservation] = await tx.select({id:jobEvents.id}).from(jobEvents)
    .where(and(eq(jobEvents.jobId,jobId),or(inArray(jobEvents.kind,["custom_charge_reservation","custom_charge_key"]),and(eq(jobEvents.kind,"job_payment_key"),sql`split_part(${jobEvents.message},':',5)='card'`)))).limit(1);
  if(processor || reservation) throw new ProtectedPaymentHistory("This job contains Clover or payment-reservation history. Do not delete it or charge again; reconcile it first.");
}
async function lockTestJob(tx:any, jobId:number) {
  await lockPaymentJob(tx, jobId);
  await assertNoProtectedPaymentHistory(tx, jobId);
}
const MANUAL_TENDERS = new Set(["cash","check","ach","zelle","cashapp","venmo","paypal"]);
// Only a local, paid non-card tender with no processor reference can be
// corrected on a real job containing valid card payment history.
function isUnreceivedManualTender(payment: { provider:string; providerRef:string|null; method:string; status:string; amountCents:number }) {
  return payment.provider === "manual" && payment.providerRef === null &&
    payment.status === "paid" && payment.amountCents > 0 && MANUAL_TENDERS.has(payment.method);
}
async function assertNoUnsettledCardOperation(tx:any, jobId:number) {
  const [pending] = await tx.select({id:payments.id}).from(payments)
    .where(and(eq(payments.jobId,jobId),inArray(payments.provider,CLOVER_HISTORY),inArray(payments.status,["processing","unknown"]))).limit(1);
  const [customReservation] = await tx.select({id:jobEvents.id}).from(jobEvents)
    .where(and(eq(jobEvents.jobId,jobId),inArray(jobEvents.kind,["custom_charge_reservation","custom_charge_key"]))).limit(1);
  if(pending || customReservation) throw new ProtectedPaymentHistory("An unresolved processor operation may exist. Reconcile it before correcting manual tender.");
  const cardMarkers = await tx.select({message:jobEvents.message}).from(jobEvents)
    .where(and(eq(jobEvents.jobId,jobId),eq(jobEvents.kind,"job_payment_key"),sql`split_part(${jobEvents.message},':',5)='card'`));
  for(const marker of cardMarkers) {
    const [attempt] = await tx.select({status:payments.status}).from(payments)
      .where(and(eq(payments.jobId,jobId),eq(payments.reference,"inv:"+marker.message.split(":")[3]))).limit(1);
    if(!attempt || !["paid","failed"].includes(attempt.status)) throw new ProtectedPaymentHistory("A card attempt is awaiting verification. Reconcile it before correcting manual tender.");
  }
}
const ALLOWED_TYPES = new Set(["lead", "job", "payment", "customer"]);

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...(init.headers || {}) }
  });
}

async function paidRevenueForJob(tx: any, jobId: number) {
  const [row] = await tx
    .select({ value: sql<number>`cast(coalesce(sum(${payments.amountCents}), 0) as int)` })
    .from(payments)
    .where(and(eq(payments.jobId, jobId), eq(payments.status, "paid")));
  return Number(row?.value || 0);
}

async function clearJob(tx: any, jobId: number) {
  await lockTestJob(tx, jobId);
  const [job] = await tx.select({ id: jobs.id, customerId: jobs.customerId }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) return { found: false, paymentsDeleted: 0 };

  const paymentRows = await tx.select({ id: payments.id }).from(payments).where(eq(payments.jobId, jobId));
  const noteRows = await tx.select({ id: serviceNotes.id }).from(serviceNotes).where(eq(serviceNotes.jobId, jobId));
  const noteIds = noteRows.map((row: { id: number }) => row.id);

  // Remove or detach every row that points at the false job before deleting it.
  await tx
    .update(campaignRecipients)
    .set({ jobId: null, bookedAt: null, revenueCents: 0, updatedAt: new Date() })
    .where(eq(campaignRecipients.jobId, jobId));
  await tx
    .update(marketingContacts)
    .set({ jobId: null, revenueCents: null, response: null, updatedAt: new Date() })
    .where(eq(marketingContacts.jobId, jobId));
  await tx.update(leads).set({ jobId: null, updatedAt: new Date() }).where(eq(leads.jobId, jobId));

  if (noteIds.length) await tx.delete(serviceNoteEvents).where(inArray(serviceNoteEvents.serviceNoteId, noteIds));
  await tx.delete(serviceNotes).where(eq(serviceNotes.jobId, jobId));
  await tx.delete(notifications).where(eq(notifications.jobId, jobId));
  await tx.delete(payments).where(eq(payments.jobId, jobId));
  await tx.delete(jobEvents).where(eq(jobEvents.jobId, jobId));
  await tx.delete(jobItems).where(eq(jobItems.jobId, jobId));
  await tx.delete(jobs).where(eq(jobs.id, jobId));

  return { found: true, paymentsDeleted: paymentRows.length, customerId: job.customerId };
}

async function clearLead(tx: any, leadId: number) {
  const [lead] = await tx
    .select({ id: leads.id, customerId: leads.customerId, jobId: leads.jobId })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead) return { found: false, jobsDeleted: 0, paymentsDeleted: 0 };

  let jobsDeleted = 0;
  let paymentsDeleted = 0;
  if (lead.jobId) {
    const result = await clearJob(tx, lead.jobId);
    if (result.found) jobsDeleted = 1;
    paymentsDeleted += result.paymentsDeleted || 0;
  }

  await tx.update(marketingContacts).set({ leadId: null, updatedAt: new Date() }).where(eq(marketingContacts.leadId, leadId));
  await tx.update(intakeFailures).set({ leadId: null }).where(eq(intakeFailures.leadId, leadId));
  await tx.delete(leadEvents).where(eq(leadEvents.leadId, leadId));
  await tx.delete(leads).where(eq(leads.id, leadId));

  return { found: true, jobsDeleted, paymentsDeleted, customerId: lead.customerId, removedPhotoLeadIds:[leadId] };
}

async function clearPayment(tx: any, paymentId: number, employeeId: number) {
  const [payment] = await tx
    .select({ id: payments.id, jobId: payments.jobId, amountCents: payments.amountCents, provider: payments.provider, providerRef: payments.providerRef })
    .from(payments)
    .where(eq(payments.id, paymentId))
    .limit(1);
  if (!payment) return { found: false };

  await lockPaymentJob(tx,payment.jobId);
  // Re-read the exact tender while holding the shared per-job lock.
  const [locked] = await tx.select({id:payments.id,jobId:payments.jobId,provider:payments.provider,providerRef:payments.providerRef,method:payments.method,status:payments.status,amountCents:payments.amountCents}).from(payments).where(eq(payments.id,paymentId)).limit(1);
  if(!locked || locked.jobId !== payment.jobId) return {found:false};
  if(CLOVER_HISTORY.includes(locked.provider)) throw new ProtectedPaymentHistory("Clover payment history cannot be deleted. Reconcile it instead.");
  if(isUnreceivedManualTender(locked)) {
    await assertNoUnsettledCardOperation(tx, payment.jobId);
  } else {
    await assertNoProtectedPaymentHistory(tx, payment.jobId);
  }
  // Retain all operation markers, processor receipts and the job itself.
  // The correction is internal only: never send a customer notice or refund.
  await tx.delete(payments).where(eq(payments.id, paymentId));
  const remainingRevenue = await paidRevenueForJob(tx, payment.jobId);
  await tx.insert(jobEvents).values({
    jobId:payment.jobId, employeeId, kind:"note",
    message:`Owner correction: payment #${locked.id} (${locked.method}, $${(locked.amountCents/100).toFixed(2)}) was removed as false/unreceived. Remaining recorded paid total: $${(remainingRevenue/100).toFixed(2)}. No refund or customer notification was sent.`
  });
  await tx
    .update(campaignRecipients)
    .set({ revenueCents: remainingRevenue, updatedAt: new Date() })
    .where(eq(campaignRecipients.jobId, payment.jobId));
  await tx
    .update(marketingContacts)
    .set({ revenueCents: remainingRevenue, updatedAt: new Date() })
    .where(eq(marketingContacts.jobId, payment.jobId));

  return {
    found: true,
    jobId: payment.jobId,
    amountCents: payment.amountCents,
    remainingRevenue,
    externalPaymentReference: Boolean(payment.providerRef),
    provider: payment.provider
  };
}

async function clearCustomer(tx: any, customerId: number) {
  const [customer] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.id, customerId)).limit(1);
  if (!customer) return { found: false, jobsDeleted: 0, leadsDeleted: 0, paymentsDeleted: 0 };

  const customerLeads = await tx.select({ id: leads.id, jobId: leads.jobId }).from(leads).where(eq(leads.customerId, customerId));
  const customerJobs = await tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.customerId, customerId));
  const jobIds = new Set<number>(customerJobs.map((row: { id: number }) => row.id));
  for (const row of customerLeads) if (row.jobId) jobIds.add(row.jobId);

  let paymentsDeleted = 0;
  for (const jobId of [...jobIds].sort((a,b)=>a-b)) {
    const result = await clearJob(tx, jobId);
    paymentsDeleted += result.paymentsDeleted || 0;
  }

  const noteRows = await tx.select({ id: serviceNotes.id }).from(serviceNotes).where(eq(serviceNotes.customerId, customerId));
  const noteIds = noteRows.map((row: { id: number }) => row.id);
  if (noteIds.length) await tx.delete(serviceNoteEvents).where(inArray(serviceNoteEvents.serviceNoteId, noteIds));
  await tx.delete(serviceNotes).where(eq(serviceNotes.customerId, customerId));

  const leadIds = customerLeads.map((row: { id: number }) => row.id);
  if (leadIds.length) {
    await tx.update(intakeFailures).set({ leadId: null }).where(inArray(intakeFailures.leadId, leadIds));
    await tx.delete(leadEvents).where(inArray(leadEvents.leadId, leadIds));
  }
  await tx.delete(leads).where(eq(leads.customerId, customerId));

  // Marketing contact rows require a customer, so test contacts go with a test customer.
  await tx.delete(marketingContacts).where(eq(marketingContacts.customerId, customerId));
  // Compliance/campaign history is retained but detached from the deleted test account.
  await tx.update(marketingConsentEvents).set({ customerId: null }).where(eq(marketingConsentEvents.customerId, customerId));
  await tx.update(marketingSuppressions).set({ customerId: null }).where(eq(marketingSuppressions.customerId, customerId));
  await tx.update(campaignRecipients).set({ customerId: null }).where(eq(campaignRecipients.customerId, customerId));
  await tx.update(campaignEvents).set({ customerId: null }).where(eq(campaignEvents.customerId, customerId));
  await tx.update(notifications).set({ customerId: null }).where(eq(notifications.customerId, customerId));

  await tx.delete(customers).where(eq(customers.id, customerId));
  return {
    found: true,
    deletedName: customer.name,
    jobsDeleted: jobIds.size,
    leadsDeleted: customerLeads.length,
    removedPhotoLeadIds:leadIds,
    paymentsDeleted
  };
}

export default async (req: Request, context: Context) => {
  const session = await readSessionCookie(req);
  if (!session) return json({ error: "Sign in again" }, { status: 401 });
  if (!isOwner(session.role)) return json({ error: "Owner / Super Admin only" }, { status: 403 });
  const [account]=await db.select({role:employees.role,active:employees.active,mustChangePin:employees.mustChangePin}).from(employees).where(eq(employees.id,session.employeeId)).limit(1);
  if(!account?.active) return json({error:"Sign in again"},{status:401});
  if(account.mustChangePin || !isOwner(account.role)) return json({error:"Owner / Super Admin only"},{status:403});

  if (req.method === "GET") {
    return json({
      ok: true,
      isOwner: true,
      types: ["lead", "job", "payment", "customer"],
      warning: "Cleanup permanently removes DCA Pro records. Deleting a payment record does not issue a Clover refund."
    });
  }
  if (req.method !== "DELETE") return json({ error: "Method not allowed" }, { status: 405 });
  if(req.headers.get("origin")!==new URL(req.url).origin) return json({error:"Same-origin request required"},{status:403});

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body" }, { status: 400 });
  }

  const type = String(body?.type || "").trim().toLowerCase();
  const id = Number(body?.id);
  const confirmation = String(body?.confirmation || "");
  if (!ALLOWED_TYPES.has(type)) return json({ error: "Choose lead, job, payment, or customer." }, { status: 400 });
  if (!Number.isInteger(id) || id <= 0) return json({ error: "A valid record ID is required." }, { status: 400 });
  if (confirmation !== CONFIRMATION) return json({ error: `Type ${CONFIRMATION} exactly to confirm.` }, { status: 400 });

  try {
    const result = await db.transaction(async (tx) => {
      if (type === "lead") return clearLead(tx, id);
      if (type === "job") return clearJob(tx, id);
      if (type === "payment") return clearPayment(tx, id, session.employeeId);
      return clearCustomer(tx, id);
    });

    if (!result?.found) return json({ error: `That ${type} no longer exists.` }, { status: 404 });

    // Only erase scoped images after successful database commit. Any failed
    // blob deletion will be retried by the canonical nightly orphan sweep.
    if(propertyPhotosEnabled(context) && "removedPhotoLeadIds" in result) {
      for(const leadId of result.removedPhotoLeadIds || []) {
        try { await removeLeadPropertyPhotos(leadId); }
        catch { console.error("Property photo cleanup deferred for lead",leadId); }
      }
    }
    console.log(`owner cleanup: ${type} ${id} permanently removed by ${session.employeeId} (${session.name})`);
    return json({ ok: true, type, id, ...result });
  } catch (error) {
    if(error instanceof ProtectedPaymentHistory) return json({error:error.message},{status:409});
    console.error("manager cleanup failed", { type, id, error });
    return json({ error: "Cleanup failed. Nothing else should be deleted until this record is reviewed." }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/manager-cleanup"
};
