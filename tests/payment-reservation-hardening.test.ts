import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(path:string)=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
test("custom charge operation binds immutable key to its original job before Clover request",()=>{
 const m=read("netlify/functions/manager-api.mts");
 const custom=m.slice(m.indexOf('if (path === "custom-charges" && method === "POST")'),m.indexOf("// --- What this app can collect"));
 assert.match(custom,/custom-charge-key:/);assert.match(custom,/custom_charge_key/);assert.match(custom,/sameKey.message!==keyMarker/);
 assert.ok(custom.indexOf("await rememberKey(job.id)")<custom.indexOf("collectInvoiceBalance"));
 assert.match(custom,/status:"payment_pending"/);
 const inv=read("lib/invoice-payment.ts");
 assert.match(inv,/clover-charge:/);assert.match(inv,/ne\(payments.id,attempt.id\)/);
 assert.match(inv,/serviceType==="Custom task"&&job.status==="payment_pending"/);
});
test("pending recovery can only bind operator-supplied ID when Clover confirms original reference",()=>{
 const r=read("lib/clover-refund-reconcile.ts");
 assert.match(r,/charge\.external_reference_id!==externalReference/);
 assert.match(r,/Date.now\(\)-payment.createdAt.getTime\(\)>5\*60\*1000/);
 assert.match(r,/confirmedInvoiceCharge/);
 assert.match(r,/recordInvoicePayment\(attempt,chargeId/);
 assert.doesNotMatch(r,/method: "POST"/);
});
