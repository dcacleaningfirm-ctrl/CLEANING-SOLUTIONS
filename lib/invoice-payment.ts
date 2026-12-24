import { alertOfficePayment } from "./office-payment-alert.js";
import crypto from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { jobEvents, jobs, payments } from "../db/schema.js";
import { invoiceBalance, type InvoiceAttempt, type Preparation } from "./invoice-payment-policy.js";

export function invoiceCloverSettings() {
  const production = (process.env.CLOVER_ENVIRONMENT || "sandbox").toLowerCase() === "production";
  return { privateKey: process.env.CLOVER_API_KEY || "", publicKey: process.env.CLOVER_PUBLIC_KEY || "", merchantId: process.env.CLOVER_MERCHANT_ID || "",
    apiUrl: production ? "https://scl.clover.com" : "https://scl-sandbox.dev.clover.com",
    sdkUrl: production ? "https://checkout.clover.com/sdk.js" : "https://checkout.sandbox.dev.clover.com/sdk.js" };
}
export function invoicePaymentsReady() {
  const s = invoiceCloverSettings(); return Boolean(s.privateKey && s.publicKey && s.merchantId);
}
export async function paidOnInvoice(jobId: number) {
  const [row] = await db.select({ cents: sql<number>`cast(coalesce(sum(${payments.amountCents}),0) as int)` }).from(payments)
    .where(and(eq(payments.jobId, jobId), eq(payments.status, "paid")));
  return Number(row?.cents || 0);
}
export async function createInvoicePaymentLink(jobId: number, customerId: number, actorId: number | null, purpose: "invoice" | "deposit" = "invoice") {
  if (!invoicePaymentsReady()) throw Error("Secure Clover payment is not configured");
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  await db.insert(jobEvents).values({ jobId, employeeId: actorId, kind: "invoice_payment_link",
    message: JSON.stringify({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), customerId, expiresAt, purpose }) });
  return { url: `https://www.dcacleaningsolutions.com/pay/${purpose}/${token}`, expiresAt };
}
export async function loadInvoicePaymentLink(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const [record] = await db.select().from(jobEvents).where(sql`case when ${jobEvents.kind} = 'invoice_payment_link' then ${jobEvents.message}::jsonb->>'tokenHash' else null end = ${hash}`).limit(1);
  if (!record) return null;
  const link = JSON.parse(record.message) as { customerId: number; expiresAt: string; purpose?: "invoice" | "deposit" };
  if (!Number.isFinite(Date.parse(link.expiresAt)) || Date.parse(link.expiresAt) <= Date.now()) return null;
  const [job] = await db.select().from(jobs).where(and(eq(jobs.id, record.jobId), eq(jobs.customerId, link.customerId))).limit(1);
  if (!job) return null;
  const paidCents = await paidOnInvoice(job.id);
  const [pending] = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.jobId, job.id), inArray(payments.status, ["processing", "unknown"]), eq(payments.provider, "clover_invoice"))).limit(1);
  const purpose = link.purpose === "deposit" ? "deposit" : "invoice";
  return { job, paidCents, purpose, invoiceBalanceCents: invoiceBalance(job.priceCents, paidCents), balanceCents: paymentDue(job.priceCents, paidCents, purpose), pending: Boolean(pending), expiresAt: link.expiresAt };
}

export async function prepareInvoiceAttempt(input: { jobId: number; customerId: number; token: string; clientKey: string; expectedCents: number; purpose?: "invoice" | "deposit"; depositTargetCents?: number; requestedCents?: number; actorId?: number; }): Promise<Preparation> {
  if (input.depositTargetCents !== undefined && (!Number.isSafeInteger(input.depositTargetCents) || input.depositTargetCents < 0)) return {kind:"changed",error:"Invalid deposit balance. Contact the DCA office."};
  if (input.requestedCents !== undefined && (!Number.isSafeInteger(input.requestedCents) || input.requestedCents < 100)) return {kind:"changed",error:"Invalid amount. Refresh and review the balance."};
  const reference = "inv:" + crypto.createHash("sha256").update(input.token + ":" + input.clientKey).digest("hex");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"invoice-payment:" + input.jobId}))`);
    const [job] = await tx.select().from(jobs).where(and(eq(jobs.id, input.jobId), eq(jobs.customerId, input.customerId))).limit(1);
    if (!job || job.status === "cancelled") return { kind: "unavailable", error: "This invoice is unavailable. Contact the DCA office." };
    const [same] = await tx.select().from(payments).where(and(eq(payments.jobId, job.id), eq(payments.reference, reference))).limit(1);
    if (same?.status === "paid") return { kind: "paid", chargeId: same.providerRef || undefined };
    if (same) return { kind: "blocked", error: same.status === "failed" ? "That payment attempt was declined. Refresh before trying again." : "Payment confirmation is pending. Do not pay again; contact the office." };
    const [pending] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.jobId, job.id), eq(payments.provider, "clover_invoice"), inArray(payments.status, ["processing", "unknown"]))).limit(1);
    if (pending) return { kind: "blocked", error: "Another payment is being verified for this invoice. Do not pay again; contact the office." };
    const [paid] = await tx.select({ cents: sql<number>`cast(coalesce(sum(${payments.amountCents}),0) as int)` }).from(payments).where(and(eq(payments.jobId, job.id), eq(payments.status, "paid")));
    const paidCents = Number(paid?.cents || 0);
    const balance = input.requestedCents !== undefined ? Math.min(invoiceBalance(job.priceCents, paidCents), input.requestedCents) : input.depositTargetCents === undefined ? paymentDue(job.priceCents, paidCents, input.purpose || "invoice") : Math.min(invoiceBalance(job.priceCents, paidCents), Math.max(0, input.depositTargetCents - paidCents));
    if (!balance) return { kind: "paid" };
    if (balance !== input.expectedCents || balance < 100 || balance > 5000000)
      return { kind: "changed", error: "The invoice balance changed. Refresh this page to review the current amount before paying." };
    const key = crypto.randomUUID();
    const externalReference = ("D" + job.id + key.replace(/-/g, "")).slice(0, 12);
    const [created] = await tx.insert(payments).values({ jobId: job.id, customerId: job.customerId, amountCents: balance,
      provider: "clover_invoice", providerRef: "attempt:" + key, status: "processing", method: "card", reference, receivedBy: input.actorId ?? null,
      note: "Invoice payment verification in progress. Clover reference " + externalReference }).returning({ id: payments.id });
    return { kind: "ready", attempt: { id: created.id, jobId: job.id, customerId: job.customerId, amountCents: balance, key, externalReference } };
  });
}

export async function recordInvoicePayment(attempt: InvoiceAttempt, chargeId: string, options: { notify?: boolean; bookingDeposit?: boolean; onAlert?: (sent: boolean) => void } = {}) {
  const recorded = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"invoice-payment:" + attempt.jobId}))`);
    const [existing] = await tx.select().from(payments).where(eq(payments.id, attempt.id)).limit(1);
    if (!existing || existing.jobId !== attempt.jobId || existing.customerId !== attempt.customerId ||
        existing.amountCents !== attempt.amountCents) throw Error("Payment reservation unavailable");
    if (existing.status === "paid") {
      if (existing.provider === "clover" && existing.providerRef === chargeId) return false;
      throw Error("Conflicting payment reservation; verification required");
    }
    if (existing.provider !== "clover_invoice" || !["processing","unknown"].includes(existing.status) ||
        !existing.providerRef || (!existing.providerRef.startsWith("attempt:") && existing.providerRef !== chargeId) ||
        /(?:Reference|reference) ([A-Za-z0-9]+)$/.exec(existing.note || "")?.[1] !== attempt.externalReference)
      throw Error("Payment reservation no longer matches; verification required");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"clover-charge:" + chargeId}))`);
    const [duplicate] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.providerRef, chargeId),ne(payments.id,attempt.id))).limit(1);
    if (duplicate && duplicate.id !== attempt.id) {
      // The other payment is not evidence this reservation was collected.
      // Throw (transaction rolls back); the caller leaves this reservation
      // pending/unknown, with no payment event and no new collection permitted.
      throw Error("Clover charge belongs to another payment; verification required");
    }
    await tx.update(payments).set({ status: "paid", provider: "clover", providerRef: chargeId,
      note: (existing.receivedBy != null ? "Staff card payment verified through Clover. Reference " : "Customer paid invoice balance through the secure Clover payment link. Reference ") + attempt.externalReference }).where(eq(payments.id, attempt.id));
    await tx.insert(jobEvents).values({ jobId: attempt.jobId, kind: "payment", message: `Invoice payment of $${(attempt.amountCents/100).toFixed(2)} received through Clover. Charge ${chargeId}.` });
    // Custom tasks are created solely to reserve a payment, not as booked
    // appointments. Complete one only after a verified full collection.
    const [job]=await tx.select({id:jobs.id,status:jobs.status,serviceType:jobs.serviceType,priceCents:jobs.priceCents}).from(jobs).where(eq(jobs.id,attempt.jobId)).limit(1);
    if(job?.serviceType==="Custom task"&&job.status==="payment_pending"){
      const [paid]=await tx.select({cents:sql<number>`cast(coalesce(sum(${payments.amountCents}),0) as int)`}).from(payments).where(and(eq(payments.jobId,attempt.jobId),eq(payments.status,"paid")));
      if(Number(paid?.cents||0)>=job.priceCents)await tx.update(jobs).set({status:"completed",completedAt:new Date()}).where(eq(jobs.id,attempt.jobId));
    }
    if(options.bookingDeposit) await tx.insert(jobEvents).values({jobId:attempt.jobId,kind:"status",message:"Deposit requirement satisfied — office appointment confirmation required"});
    return true;
  });
  if (recorded && options.notify !== false) {
    const sent = await alertOfficePayment({ ...attempt, chargeId }).catch(() => {
      console.error("Office payment alert failed", { jobId: attempt.jobId }); return false;
    });
    options.onAlert?.(sent);
  }
  return Boolean(recorded);
}
export async function recordInvoicePaymentFailure(attempt: InvoiceAttempt, uncertain: boolean, chargeId?: string) {
  await db.update(payments).set({ status: uncertain ? "unknown" : "failed", ...(uncertain && typeof chargeId === "string" && /^[A-Za-z0-9_-]{6,100}$/.test(chargeId) ? {
      providerRef: sql`case when ${payments.providerRef} like 'attempt:%' then ${chargeId} else ${payments.providerRef} end`
    } : {}),
    note: uncertain ? "Invoice card payment outcome needs Clover verification. Do not collect again. Reference " + attempt.externalReference : "Invoice card payment declined; no paid balance recorded. Reference " + attempt.externalReference })
    .where(and(eq(payments.id, attempt.id), eq(payments.jobId,attempt.jobId), eq(payments.customerId,attempt.customerId), eq(payments.amountCents,attempt.amountCents),
      eq(payments.provider, "clover_invoice"), inArray(payments.status, uncertain ? ["processing", "unknown"] : ["processing"])));
}

export function paymentDue(total: number, paid: number, purpose: "invoice" | "deposit") {
  const balance = invoiceBalance(total, paid);
  return purpose === "deposit" ? Math.min(balance, Math.max(0, Math.ceil(total * .20) - paid)) : balance;
}
