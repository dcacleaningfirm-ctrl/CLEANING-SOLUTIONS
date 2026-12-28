import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { registerHooks } from "node:module";

// Runs the real payment handlers and receipt with Clover, the database and
// office alerts replaced in memory. Nothing here can charge or message anyone.
const state = (globalThis as any).__bbb = { collected: 0, pending: false, inserts: [] as any[], failures: [] as any[] };
const stubs: Record<string, string> = {
  "/db/index.ts": `const s=globalThis.__bbb;const q=r=>({from(){return this},innerJoin(){return this},where(){return this},limit(){return this},then(a,b){return Promise.resolve(r).then(a,b)}});
    export const db={select(f){return q("value" in f?[{value:s.collected}]:"jobId" in f?[{jobId:41,customerId:7,serviceType:"Carpet </script> special",source:"website",priceCents:19900,status:"scheduled"}]:"id" in f && s.pending?[{id:1}]:[])},
    insert(){return {values:async v=>{s.inserts.push(v);if(v.amountCents)s.collected+=v.amountCents}}}};`,
  "/lib/voice-payment.ts": `export const getVoicePaymentLink=async()=>({jobId:41,customerId:7,amountCents:3980});export const markVoicePaymentUsed=async()=>{};`,
  "/lib/office-payment-alert.ts": `export const alertOfficePayment=async()=>false;`,
  "/lib/invoice-payment.ts": `const s=globalThis.__bbb;
    export const invoiceCloverSettings=()=>({privateKey:"test",publicKey:"test",merchantId:"test",apiUrl:"https://clover.invalid",sdkUrl:"https://clover.invalid/sdk.js"});
    export const loadInvoicePaymentLink=async t=>({purpose:t,job:{id:41,customerId:7,status:"scheduled",priceCents:19900,serviceType:"Carpet </script> special"},paidCents:s.collected,balanceCents:s.collected?0:3980,pending:s.pending});
    export const prepareInvoiceAttempt=async()=>s.pending?{kind:"blocked",error:"Pending"}:s.collected?{kind:"paid"}:(s.pending=true,{kind:"ready",attempt:{id:1,jobId:41,customerId:7,amountCents:3980,key:"k",externalReference:"D41"}});
    export const recordInvoicePayment=async a=>{s.collected+=a.amountCents;s.pending=false};export const recordInvoicePaymentFailure=async(a,u)=>{s.failures.push(u);s.pending=u};`
};
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith(".") && specifier.endsWith(".js") && /\/(netlify\/functions|lib|db)\//.test(context.parentURL || "") ? specifier.slice(0, -3) + ".ts" : specifier, context);
  },
  load(url, context, next) {
    const key = Object.keys(stubs).find(name => url.endsWith(name));
    return key ? { format: "module", shortCircuit: true, source: stubs[key] } : next(url, context);
  }
});
(globalThis as any).Netlify = { env: { get: (name: string) => name === "CLOVER_ENVIRONMENT" ? "sandbox" : "test" } };
const { default: voice } = await import("../netlify/functions/voice-payment.mts");
const { default: invoice } = await import("../netlify/functions/invoice-payment.mts");

const good = { id: "CH_NEW", amount: 3980, currency: "usd", paid: true, captured: true, status: "succeeded" };
const origin = "https://www.dcacleaningsolutions.com";
async function withClover<T>(status: number, charge: unknown, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json(charge, { status })) as typeof fetch;
  try { return await run(); } finally { globalThis.fetch = original; }
}
const reset = () => { state.collected = 0; state.pending=false; state.inserts = []; state.failures = []; };
const voicePay = (status: number, charge: unknown) => withClover(status, charge, async () => (await voice(
  new Request(origin + "/pay/voice/t", { method: "POST", headers:{origin}, body: JSON.stringify({ cardToken: "clv_testtoken", idempotencyKey: "a".repeat(20), expectedCents:3980 }) }),
  { params: { token: "t" }, ip: "127.0.0.1" } as any)).json() as Promise<any>);

function browser() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) };
}
const receiptScript = fs.readFileSync(new URL("../deposit-receipt.html", import.meta.url), "utf8").match(/<script>\n([\s\S]*?)<\/script>/)![1];
function openReceipt(sessionStorage: ReturnType<typeof browser>, history: any = { state: null }) {
  history.replaceState = (s: any) => { history.state = s; };
  const window: any = { dataLayer: [], gtag: (...args: any[]) => window.dataLayer.push(args) }, el = { textContent: "" };
  vm.runInNewContext(receiptScript, { window, sessionStorage, history, Intl, document: { querySelector: () => el, getElementById: () => el } });
  return JSON.parse(JSON.stringify(window.dataLayer));
}

// Executes the inline checkout script served by /pay/deposit or /pay/invoice.
async function payEmailedLink(purpose: "deposit" | "invoice", status: number, charge: unknown, sessionStorage = browser()) {
  const context = { params: { token: purpose }, ip: "127.0.0.1" } as any;
  const html = await (await invoice(new Request(`${origin}/pay/${purpose}/x`), context)).text();
  assert.doesNotMatch(html, /googletagmanager|GTM-|dca_deposit_paid|meta-pixel/);
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1];
  const nav: string[] = [], elements: Record<string, any> = {};
  let submit: any;
  const element = (id: string) => elements[id] ||= { addEventListener: (_: string, f: any) => { submit = f; } };
  vm.runInNewContext(script, { sessionStorage, crypto, JSON, Error,
    document: { getElementById: element, createElement: () => ({ click() { nav.push((this as any).href); } }) },
    location: { pathname: `/pay/${purpose}/x`, reload: () => nav.push("reload") },
    Clover: class { elements() { return { create: () => ({ mount() {} }) }; } async createToken() { return { token: "clv_testtoken" }; } },
    fetch: (path: string, init: any) => withClover(status, charge, () => invoice(new Request(origin + path, { ...init, headers: { ...init.headers, origin } }), context))
  });
  await submit({ preventDefault() {} });
  return { nav, sessionStorage };
}

test("website deposit is reportable only when Clover confirms the exact paid, captured USD charge", async () => {
  reset();
  const paid = await voicePay(200, good);
  assert.deepEqual([paid.depositConfirmed, paid.chargeId, paid.amountCents], [true, "CH_NEW", 3980]);
  const repeat = await voicePay(200, { ...good, id: "CH_SECOND" });
  assert.equal(repeat.chargeId, undefined);
  assert.equal(repeat.depositConfirmed, false);
  for (const bad of [{ status: "pending" }, { status: "failed" }, { paid: false }, { captured: false }, { amount: 100 }, { currency: "cad" }]) {
    reset();
    assert.equal((await voicePay(200, { ...good, ...bad })).depositConfirmed, false, JSON.stringify(bad));
    assert.equal(state.collected,0); assert.equal(state.pending,true);
    assert.equal((await voicePay(200,good)).depositConfirmed,false);assert.equal(state.collected,0);
  }
  reset();
  assert.ok((await voicePay(402, { message: "Declined" })).error);
  assert.equal(state.inserts.length, 0);
  reset();
  const html = await (await voice(new Request(origin + "/pay/voice/t"), { params: { token: "t" } } as any)).text();
  assert.match(html, /if\(data\.depositConfirmed && data\.chargeId && data\.amountCents>0\)/);
  assert.ok(html.indexOf("if(!data.depositConfirmed") < html.indexOf("sessionStorage.setItem('dca-paid-receipt'")) ;
  assert.doesNotMatch(html, /gtag\('event','purchase'/);
  assert.doesNotMatch(html, /googletagmanager|GTM-|dca_deposit_paid/);
});

test("emailed booking deposit reports its Clover charge exactly once", async () => {
  reset();
  const { nav, sessionStorage } = await payEmailedLink("deposit", 200, good);
  assert.deepEqual(nav, ["/deposit-receipt"]);
  const handoff = sessionStorage.getItem("dca-paid-receipt")!;
  assert.deepEqual(Object.keys(JSON.parse(handoff)).sort(), ["cents", "charge", "job", "service"]);
  const history = { state: null };
  assert.deepEqual(openReceipt(sessionStorage, history), [
    { event: "dca_deposit_paid", transaction_id: "CH_NEW", value: 39.8, currency: "USD" },
    ["event", "purchase", { send_to: "G-HK9LGE14TK", transaction_id: "CH_NEW", value: 39.8, currency: "USD",
      items: [{ item_name: "Booking deposit", quantity: 1, price: 39.8 }] }]
  ]);
  assert.deepEqual(openReceipt(sessionStorage, history), [], "reload");
  sessionStorage.setItem("dca-paid-receipt", handoff);
  assert.deepEqual(openReceipt(sessionStorage), [], "repeated handoff");
  assert.deepEqual(openReceipt(browser()), [], "direct visit");
});

test("declines, unconfirmed charges, already-paid retries and full invoices never reach the conversion receipt", async () => {
  for (const [status, charge] of [[402, { error: { message: "Declined" } }], [200, { ...good, status: "pending" }], [500, {}]] as const) {
    reset();
    const result = await payEmailedLink("deposit", status, charge);
    assert.deepEqual(result.nav, []);
    assert.equal(result.sessionStorage.getItem("dca-paid-receipt"), null);
  }
  reset();
  const invoicePaid = await payEmailedLink("invoice", 200, good);
  assert.deepEqual(invoicePaid.nav, ["reload"]);
  assert.equal(invoicePaid.sessionStorage.getItem("dca-paid-receipt"), null);
  const again = await withClover(200, good, async () => (await invoice(new Request(origin + "/pay/deposit/x", { method: "POST", headers: { origin },
    body: JSON.stringify({ cardToken: "clv_testtoken", clientKey: "a".repeat(20), expectedCents: 3980 }) }), { params: { token: "deposit" } } as any)).json() as any);
  assert.equal(again.alreadyPaid, true);
  assert.equal(again.amountCents, undefined);
});

test("move packages use the shared zero-revenue booking request handoff", () => {
  const page = fs.readFileSync(new URL("../move-in-move-out-cleaning.html", import.meta.url), "utf8");
  assert.match(page, /window\.dcaContinueToDeposit\(data\)/);
  const push = fs.readFileSync(new URL("../meta-pixel.js", import.meta.url), "utf8").match(/dataLayer\.push\(\{ event: "dca_booking_request"[\s\S]*?\}\)/)![0];
  assert.doesNotMatch(push, /value|currency|transaction_id/);
});

test("shared receipt queues Google config before confirmed purchase; unavailable storage fails closed", () => {
  const html = fs.readFileSync(new URL("../deposit-receipt.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="/meta-pixel.js"') < html.indexOf('var fresh ='));
  const meta = fs.readFileSync(new URL("../meta-pixel.js", import.meta.url), "utf8");
  assert.match(meta, /var GA4_ID = "G-HK9LGE14TK"/);
  assert.match(meta, /window.gtag\("config", GA4_ID\)/);
  const data = JSON.stringify({charge: "CH_NEW",cents:3980,job:41,service:"Booking deposit"});
  const blocked = { getItem(){throw Error("blocked")},setItem(){throw Error("blocked")},removeItem(){throw Error("blocked")} };
  assert.deepEqual(openReceipt(blocked), []);
  const readOnly = {getItem(k:string){return k==="dca-paid-receipt"?data:null},setItem(){throw Error("blocked")},removeItem(){}};
  assert.deepEqual(openReceipt(readOnly), []);
  assert.deepEqual(openReceipt(readOnly), []);
});
