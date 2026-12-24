import { and, asc, eq, gt, ne, or, sql } from "drizzle-orm";
import { getStore } from "@netlify/blobs";
import { recordInvoicePayment } from "./invoice-payment.js";
import { confirmedRefundAmount, pendingChargeEvidence } from "./clover-refund-policy.js";
import { db } from "../db/index.js";
import { campaignRecipients, marketingContacts, payments } from "../db/schema.js";

export interface CloverRefundConfig {
  apiKey: string;
  environment: string;
}

function baseUrl(environment: string) {
  return String(environment || "sandbox").trim().toLowerCase() === "production"
    ? "https://scl.clover.com"
    : "https://scl-sandbox.dev.clover.com";
}

export async function reconcileCloverRefundForPayment(
  paymentId: number,
  config: CloverRefundConfig,
  suppliedChargeId?: string,
  deferPublicAlert = false
) {
  const [payment] = await db
    .select({
      id: payments.id,
      jobId: payments.jobId,
      customerId: payments.customerId,
      amountCents: payments.amountCents,
      provider: payments.provider,
      providerRef: payments.providerRef,
      status: payments.status, createdAt:payments.createdAt, note:payments.note, receivedBy:payments.receivedBy
    })
    .from(payments)
    .where(eq(payments.id, paymentId))
    .limit(1);

  if (!payment) return { ok: false, reason: "missing" as const };
  const pending = payment.provider === "clover_invoice" && (payment.status === "unknown" || (payment.status === "processing" && !!payment.createdAt && Date.now()-payment.createdAt.getTime()>5*60*1000));
  if (!(payment.provider==="clover"&&payment.status==="paid" || pending) || !payment.providerRef || payment.amountCents<=0)
    return {ok:false,reason:"not_clover_charge" as const,payment};
  const manual = payment.providerRef.startsWith("attempt:");
  const chargeId = manual ? String(suppliedChargeId||"").trim() : payment.providerRef;
  const externalReference = /(?:Reference|reference) ([A-Za-z0-9]+)$/.exec(payment.note||"")?.[1];
  if(!/^[A-Za-z0-9_-]{6,100}$/.test(chargeId) || (manual && !pending) || (pending && !externalReference))
    return {ok:false,reason:"not_clover_charge" as const,payment};
  if(suppliedChargeId&&!manual&&suppliedChargeId!==chargeId)
    return {ok:false,reason:"not_clover_charge" as const,payment};

  const response = await fetch(`${baseUrl(config.environment)}/v1/charges/${encodeURIComponent(chargeId)}`, {
    method: "GET",
    signal: AbortSignal.timeout(2500),
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      Accept: "application/json"
    }
  });

  let charge: any = null;
  try {
    charge = await response.json();
  } catch {
    charge = null;
  }
  if (!response.ok) {
    return {
      ok: false,
      reason: "clover_lookup_failed" as const,
      status: response.status,
      detail: charge?.message || charge?.error || null,
      payment
    };
  }

  const chargeStatus = String(charge?.status || "").toLowerCase();
  if (pending) {
    // Provider id, exact amount/currency and original external reference are
    // mandatory; a failed, missing or ambiguous lookup never clears the lock.
    const evidence = pendingChargeEvidence(charge,response.status,{chargeId,amountCents:payment.amountCents,externalReference});
    if(evidence==="refunded_capture")
      return {ok:false,reason:"refunded_pending_capture" as const,payment};
    if(evidence!=="confirmed") return {ok:false,reason:"clover_lookup_failed" as const,payment};
    const attempt={id:payment.id,jobId:payment.jobId,customerId:payment.customerId,amountCents:payment.amountCents,key:"reconcile-only",externalReference:externalReference!};
    const recorded=await recordInvoicePayment(attempt,chargeId,{notify:payment.receivedBy==null&&!deferPublicAlert});
    return {ok:true,changed:false,confirmed:recorded,confirmedStaff:recorded&&payment.receivedBy!=null,customerId:payment.customerId,amountCents:payment.amountCents,paymentId:payment.id,jobId:payment.jobId,chargeId,chargeStatus,refundedCents:0,netPaidCents:payment.amountCents};
  }
  const refundedCents = confirmedRefundAmount(charge, { chargeId: payment.providerRef, amountCents: payment.amountCents });
  if (refundedCents === null) return { ok: false, reason: "clover_lookup_failed" as const, payment };
  const refundRef = `refund:${payment.providerRef}`;
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"invoice-payment:" + payment.jobId}))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"clover-charge:" + payment.providerRef}))`);
    const [capture] = await tx.select().from(payments).where(eq(payments.id,payment.id)).limit(1);
    if (!capture || capture.status!=="paid" || capture.provider!=="clover" || capture.providerRef!==payment.providerRef ||
        capture.jobId!==payment.jobId || capture.customerId!==payment.customerId || capture.amountCents!==payment.amountCents)
      return {ok:false,reason:"clover_lookup_failed" as const,payment};
    const [otherCapture] = await tx.select({id:payments.id}).from(payments)
      .where(and(eq(payments.provider,"clover"),eq(payments.status,"paid"),eq(payments.providerRef,payment.providerRef),ne(payments.id,payment.id))).limit(1);
    if(otherCapture) return {ok:false,reason:"clover_lookup_failed" as const,payment};
    const refundRows = await tx.select({ id: payments.id, amountCents: payments.amountCents, jobId:payments.jobId, customerId:payments.customerId,status:payments.status })
      .from(payments).where(and(eq(payments.provider, "clover_refund"), eq(payments.providerRef, refundRef))).limit(2);
    if (refundRows.length>1) return {ok:false,reason:"clover_lookup_failed" as const,payment};
    const [existingRefund]=refundRows;
    // Do not reverse an existing refund on stale or inconsistent provider data.
    if (existingRefund && (existingRefund.status!=="paid" || existingRefund.jobId!==payment.jobId || existingRefund.customerId!==payment.customerId || existingRefund.amountCents>=0 || refundedCents < -existingRefund.amountCents)) return { ok:false, reason:"clover_lookup_failed" as const, payment };
    const changed = refundedCents > 0 && (!existingRefund || existingRefund.amountCents !== -refundedCents);
    if (changed) {
      const values = { amountCents: -refundedCents, status: "paid", method: "refund", reference: payment.providerRef,
        note: `Automatically reconciled from Clover charge ${payment.providerRef}; charge status ${chargeStatus || "unknown"}.` };
      if (existingRefund) await tx.update(payments).set(values).where(eq(payments.id, existingRefund.id));
      else await tx.insert(payments).values({ jobId:payment.jobId,customerId:payment.customerId,provider:"clover_refund",providerRef:refundRef,receivedBy:null,...values });
    }
    const [row] = await tx.select({value:sql<number>`cast(coalesce(sum(${payments.amountCents}),0) as int)`})
      .from(payments).where(and(eq(payments.jobId,payment.jobId),eq(payments.status,"paid")));
    const netPaid = Number(row?.value || 0);
    if (changed) {
      await tx.update(campaignRecipients).set({ revenueCents:netPaid,updatedAt:new Date() }).where(eq(campaignRecipients.jobId,payment.jobId));
      await tx.update(marketingContacts).set({ revenueCents:netPaid,updatedAt:new Date() }).where(eq(marketingContacts.jobId,payment.jobId));
    }
    return { ok:true,paymentId:payment.id, jobId:payment.jobId,chargeId:payment.providerRef,chargeStatus,refundedCents,netPaidCents:netPaid,changed };
  });
}

export async function reconcileRecentCloverRefunds(
  config: CloverRefundConfig,
  limit = 75
) {
  const started = Date.now();
  const store = getStore({ name:"clover-refund-cursor", consistency:"strong" });
  let cursor = Number(await store.get("last-payment-id") || "0");
  if (!Number.isSafeInteger(cursor) || cursor < 0) cursor=0;
  const batchLimit = Math.max(1, Math.min(8, limit));
  const query = (after:number) => db.select({id:payments.id}).from(payments).where(and(
    or(and(eq(payments.provider,"clover"),eq(payments.status,"paid")),and(eq(payments.provider,"clover_invoice"),or(eq(payments.status,"unknown"),and(eq(payments.status,"processing"),sql`${payments.createdAt} < now() - interval '5 minutes'`)),sql`${payments.providerRef} not like 'attempt:%'`)),sql`${payments.amountCents} > 0`,
    sql`${payments.providerRef} is not null`,gt(payments.id,after))).orderBy(asc(payments.id)).limit(batchLimit);
  let rows = await query(cursor);
  if (!rows.length && cursor) {cursor=0;rows=await query(0);}
  let checked=0,changed=0,failed=0,confirmed=0,confirmedStaff=0;
  const confirmedAlerts: {jobId:number;chargeId:string;paymentId:number;staff:boolean;customerId:number;amountCents:number}[] = [];
  for (let i=0;i<rows.length;i+=3) {
    if (Date.now()-started>6000) break;
    const part=rows.slice(i,i+3);
    await Promise.all(part.map(async row=>{
      checked++;
      try {
        const result=await reconcileCloverRefundForPayment(row.id,config,undefined,true);
        if(result.ok&&result.changed)changed++;
        if(result.ok&&"confirmed" in result&&result.confirmed){confirmed++;confirmedAlerts.push({jobId:result.jobId,chargeId:result.chargeId,paymentId:result.paymentId,staff:result.confirmedStaff,customerId:result.customerId,amountCents:result.amountCents});}
        if(result.ok&&"confirmedStaff" in result&&result.confirmedStaff)confirmedStaff++;
        if(!result.ok)failed++;
      } catch {
        failed++;
        console.error("Clover refund reconciliation failed",{paymentId:row.id});
      }
    }));
    cursor=part.at(-1)!.id;
  }
  await store.set("last-payment-id",String(cursor));
  return {checked,changed,failed,confirmed,confirmedStaff,confirmedAlerts,deferred:rows.length-checked};
}
