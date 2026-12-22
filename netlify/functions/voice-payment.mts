import { and, eq, inArray, sql } from "drizzle-orm";
import type { Config, Context } from "@netlify/functions";
import { db } from "../../db/index.js";
import { customers, jobs, payments } from "../../db/schema.js";
import { money } from "../../lib/voice-agent.js";
import { getVoicePaymentLink, markVoicePaymentUsed } from "../../lib/voice-payment.js";
import { collectInvoiceBalance } from "../../lib/invoice-payment-policy.js";
import { prepareInvoiceAttempt, recordInvoicePayment, recordInvoicePaymentFailure } from "../../lib/invoice-payment.js";

function htmlEscape(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string
  );
}

function cloverSettings() {
  const environment = (Netlify.env.get("CLOVER_ENVIRONMENT") || "sandbox").trim().toLowerCase() === "production"
    ? "production"
    : "sandbox";
  return {
    privateKey: Netlify.env.get("CLOVER_API_KEY") || "",
    publicKey: Netlify.env.get("CLOVER_PUBLIC_KEY") || "",
    merchantId: Netlify.env.get("CLOVER_MERCHANT_ID") || "",
    apiUrl: environment === "production" ? "https://scl.clover.com" : "https://scl-sandbox.dev.clover.com",
    sdkUrl: environment === "production" ? "https://checkout.clover.com/sdk.js" : "https://checkout.sandbox.dev.clover.com/sdk.js"
  };
}

async function collectedForJob(jobId: number): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`cast(coalesce(sum(${payments.amountCents}), 0) as int)` })
    .from(payments)
    .where(and(eq(payments.jobId, jobId), eq(payments.status, "paid")));
  return Number(row?.value || 0);
}

async function loadPayment(token: string) {
  const link = await getVoicePaymentLink(token);
  if (!link) return null;
  const [row] = await db
    .select({
      jobId: jobs.id,
      customerId: jobs.customerId,
      serviceType: jobs.serviceType,
      priceCents: jobs.priceCents,
      status: jobs.status,
      source: jobs.source,
      customerName: customers.name,
      customerPhone: customers.phone
    })
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .where(and(eq(jobs.id, link.jobId), eq(jobs.customerId, link.customerId)))
    .limit(1);
  if (!row) return null;
  const [pending] = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.jobId, row.jobId), eq(payments.provider, "clover_invoice"), inArray(payments.status, ["processing", "unknown"]))).limit(1);
  return { link, row, collectedCents: await collectedForJob(row.jobId), pending: Boolean(pending) };
}

function page(input: {
  token: string;
  jobId: number;
  serviceType: string;
  amountCents: number;
  paid: boolean;
  publicKey?: string;
  merchantId?: string;
  sdkUrl?: string;
  unavailable?: boolean;
  pending?: boolean;
}): Response {
  const config = JSON.stringify({
    token: input.token,
    publicKey: input.publicKey || "",
    merchantId: input.merchantId || "",
    jobId: input.jobId,
    serviceType: input.serviceType,
    amountCents: input.amountCents
  }).replace(/</g, "\\u003c");
  const content = input.paid
    ? `<div class="success">✓</div><p class="eyebrow">PAYMENT CONFIRMED</p><h1>Deposit received</h1><div class="summary"><span>${htmlEscape(input.serviceType)}</span><strong>Job #${input.jobId}</strong><small>Your booking is now in DCA Pro. The office will contact you to confirm the exact appointment time.</small></div><a class="call" href="tel:4704853123">Questions? Call (470) 485-3123</a>`
    : input.pending
      ? `<h1>Payment verification pending</h1><p>Do not pay again. Call the DCA office at (470) 485-3123.</p>`
      : input.unavailable
      ? `<h1>Secure payment is unavailable</h1><p>Please call <a href="tel:4704853123">(470) 485-3123</a> and reference job #${input.jobId}.</p>`
      : `<p class="eyebrow">DCA CLEANING SOLUTIONS</p><h1>Secure booking deposit</h1><div class="summary"><span>${htmlEscape(input.serviceType)}</span><strong>${money(input.amountCents)}</strong><small>Job #${input.jobId} · Your appointment is confirmed by the office after the deposit is received.</small></div>
         <form id="pay-form"><label>Card number<div class="field" id="card-number"></div></label><div class="grid"><label>Expiration<div class="field" id="card-date"></div></label><label>Security code<div class="field" id="card-cvv"></div></label></div><label>Billing ZIP<div class="field" id="card-postal"></div></label><p id="error" class="error" hidden></p><button id="submit" disabled>Loading secure card form…</button></form><p class="fine">Card information goes directly to Clover and is not stored by DCA Cleaning Solutions.</p>`;
  const script = input.paid || input.unavailable || input.pending ? "" : `<script src="/meta-pixel.js"></script><script src="${input.sdkUrl}"></script><script>
    const cfg=${config}; const button=document.getElementById('submit'); const error=document.getElementById('error');
    function fail(message,locked=false){error.textContent=message||'Check the card details and try again.';error.hidden=false;button.disabled=locked;button.textContent=locked?'Verification pending':'Pay ${money(input.amountCents)} deposit';}
    try { const clover=new Clover(cfg.publicKey,{merchantId:cfg.merchantId}); const elements=clover.elements(); const styles={body:{fontFamily:'Arial,sans-serif',fontSize:'16px'},input:{color:'#111827'}}; elements.create('CARD_NUMBER',styles).mount('#card-number'); elements.create('CARD_DATE',styles).mount('#card-date'); elements.create('CARD_CVV',styles).mount('#card-cvv'); elements.create('CARD_POSTAL_CODE',styles).mount('#card-postal'); button.disabled=false;button.textContent='Pay ${money(input.amountCents)} deposit';
      document.getElementById('pay-form').addEventListener('submit',async function(event){event.preventDefault();if(button.disabled)return;let sent=false;error.hidden=true;button.disabled=true;button.textContent='Processing…';try{const result=await clover.createToken();if(!result||!result.token)throw new Error('Check the card details and try again.');const key=(crypto.randomUUID?crypto.randomUUID():Date.now()+'_'+Math.random().toString(36).slice(2)).replace(/-/g,'_');sent=true;const response=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cardToken:result.token,idempotencyKey:key,expectedCents:cfg.amountCents})});const data=await response.json();if(!response.ok){fail(data.error||'Payment could not be completed.',response.status!==400);return;}if(data.alreadyPaid){location.reload();return;}if(!data.depositConfirmed||!data.chargeId||!(data.amountCents>0)){fail('Payment verification pending. Do not pay again.',true);return;}try{if(typeof gtag==='function')gtag('event','purchase',{transaction_id:data.chargeId,value:data.amountCents/100,currency:'USD',items:[{item_name:data.serviceType||cfg.serviceType,item_category:'deposit'}]});}catch(e){}try{if(typeof fbq==='function')fbq('track','Purchase',{value:data.amountCents/100,currency:'USD',content_name:data.serviceType||cfg.serviceType,content_category:'deposit'},{eventID:data.chargeId});}catch(e){}if(data.depositConfirmed && data.chargeId && data.amountCents>0){try{sessionStorage.setItem('dca-paid-receipt',JSON.stringify({charge:data.chargeId,cents:data.amountCents,job:data.jobId,service:data.serviceType||cfg.serviceType}));var link=document.createElement('a');link.href='/deposit-receipt';link.rel='noreferrer';link.click();return;}catch(e){}}document.body.innerHTML='<main><div class="success">✓</div><p class="eyebrow">PAYMENT CONFIRMED</p><h1>Deposit received</h1><div class="summary"><span>'+String(data.serviceType||cfg.serviceType)+'</span><strong>'+new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(data.amountCents/100)+'</strong><small>Job #'+data.jobId+' is now in DCA Pro. Please contact the office to confirm your appointment time.</small></div><a class="call" href="tel:4704853123">Questions? Call (470) 485-3123</a></main>';}catch(err){fail(sent?'Payment status could not be confirmed. Refresh to check status before trying again, or call (470) 485-3123.':err.message,sent);}});
    } catch(err){fail('The secure card form could not load. Please refresh this page.');}
  </script>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DCA Secure Deposit</title><style>body{margin:0;background:#101010;color:#171717;font-family:Arial,sans-serif}main{max-width:520px;margin:32px auto;background:#fff;padding:28px;border-top:8px solid #d4af37;border-radius:12px;box-sizing:border-box}h1{margin:8px 0 20px}.eyebrow{color:#8a6b00;font-weight:800;letter-spacing:.12em}.summary{display:grid;gap:7px;background:#f7f3e8;padding:18px;border-radius:8px;margin-bottom:22px}.summary strong{font-size:28px}.summary small{line-height:1.4}label{display:block;font-weight:700;margin:14px 0}.field{height:46px;border:1px solid #b8b8b8;border-radius:7px;margin-top:7px;padding:2px 8px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}button,.call{display:block;width:100%;box-sizing:border-box;border:0;border-radius:7px;background:#111;color:#f1cc4f;padding:15px;font-size:17px;font-weight:800;margin-top:12px;text-align:center;text-decoration:none}button:disabled{opacity:.6}.error{color:#a11212;background:#fff0f0;padding:10px}.fine{font-size:13px;color:#555;line-height:1.5}.success{display:grid;place-items:center;width:58px;height:58px;border-radius:50%;background:#276749;color:#fff;font-size:34px}a{color:#6d5200}@media(max-width:560px){main{margin:0;min-height:100vh;border-radius:0}.grid{grid-template-columns:1fr}}</style></head><body><main>${content}</main>${script}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export default async (req: Request, context: Context) => {
  const token = String(context.params.token || "");
  const payment = await loadPayment(token);
  if (!payment) return new Response("Payment link not found or expired", { status: 404 });
  const remaining = Math.min(Math.max(0, payment.row.priceCents - payment.collectedCents), Math.max(0, payment.link.amountCents - payment.collectedCents));
  const settings = cloverSettings();

  if (req.method === "GET") {
    return page({
      token,
      jobId: payment.row.jobId,
      serviceType: payment.row.serviceType,
      amountCents: remaining,
      paid: remaining === 0 && !payment.pending && payment.row.status !== "cancelled",
      pending: payment.pending,
      publicKey: settings.publicKey,
      merchantId: settings.merchantId,
      sdkUrl: settings.sdkUrl,
      unavailable: payment.row.status === "cancelled" || !settings.privateKey || !settings.publicKey || !settings.merchantId
    });
  }
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  if (req.headers.get("origin") !== new URL(req.url).origin) return Response.json({ error: "Invalid payment origin" }, { status: 403 });
  if (!settings.privateKey || !settings.publicKey || !settings.merchantId) return Response.json({ error: "Secure payment is unavailable. Call (470) 485-3123." }, { status: 503 });
  if (payment.pending) return Response.json({ error: "Payment verification is pending. Do not pay again; contact the office.", depositConfirmed: false }, { status: 409 });
  const body = (await req.json().catch(() => ({}))) as { cardToken?: string; idempotencyKey?: string; expectedCents?: number };
  if (!/^clv_[A-Za-z0-9_-]{5,300}$/.test(body.cardToken || "") || !/^[A-Za-z0-9_-]{16,100}$/.test(body.idempotencyKey || "") || !Number.isSafeInteger(body.expectedCents)) return Response.json({ error: "Refresh the secure card form and try again." }, { status: 400 });
  let officeAlertSent = false;
  const result = await collectInvoiceBalance({
    prepare: () => prepareInvoiceAttempt({ jobId: payment.row.jobId, customerId: payment.row.customerId, token, purpose: "deposit", depositTargetCents: payment.link.amountCents, clientKey: body.idempotencyKey!, expectedCents: body.expectedCents! }),
    charge: async attempt => {
      const response = await fetch(settings.apiUrl + "/v1/charges", { method: "POST", signal: AbortSignal.timeout(12000), headers: { authorization: "Bearer " + settings.privateKey, "content-type": "application/json", "idempotency-key": attempt.key, "x-forwarded-for": context.ip }, body: JSON.stringify({ amount: attempt.amountCents, currency: "usd", source: body.cardToken, capture: true, ecomind: "ecom", external_reference_id: attempt.externalReference, description: `DCA booking deposit - job #${attempt.jobId}`, metadata: { jobId: String(attempt.jobId), source: payment.row.source || "website" } }) });
      return { httpStatus: response.status, charge: await response.json().catch(() => ({})) };
    }, recordPaid: (attempt,chargeId) => recordInvoicePayment(attempt,chargeId,{bookingDeposit:true,onAlert:sent=>{officeAlertSent=sent;}}), recordFailure: recordInvoicePaymentFailure
  });
  if (result.ok && !result.alreadyPaid) await markVoicePaymentUsed(payment.link).catch(() => {});
  return Response.json({ ...result, success: result.ok, depositConfirmed: result.ok && !result.alreadyPaid, customerReceiptSent:false, officeAlertSent, jobId: payment.row.jobId, serviceType: payment.row.serviceType }, { status: result.status });
};

export const config: Config = {
  path: "/pay/voice/:token",
  method: ["GET", "POST"]
};
