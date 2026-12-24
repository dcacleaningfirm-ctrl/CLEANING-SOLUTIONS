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
 assert.match(read("lib/clover-refund-policy.ts"),/charge\?\.external_reference_id !== expected\.externalReference/);
 assert.match(r,/Date.now\(\)-payment.createdAt.getTime\(\)>5\*60\*1000/);
 assert.match(r,/pendingChargeEvidence/);
 assert.match(r,/recordInvoicePayment\(attempt,chargeId/);
 assert.doesNotMatch(r,/method: "POST"/);
});

test("recovery locks foreign duplicates, never marks an unknown as failed, and staff alerts are charge-key deduped",()=>{
  const inv=read("lib/invoice-payment.ts"),r=read("lib/clover-refund-reconcile.ts");
  assert.match(inv,/throw Error\("Clover charge belongs to another payment/);
  assert.doesNotMatch(inv,/status: "duplicate"/);
  assert.match(inv,/uncertain \? \["processing", "unknown"\] : \["processing"\]/);
  assert.match(r,/reason:"refunded_pending_capture"/);
  assert.doesNotMatch(r,/recordInvoicePaymentFailure/);
  for(const path of ["netlify/functions/manager-payment-reconcile.mts","netlify/functions/payment-refund-reconcile.mts"])
    assert.match(read(path),/queueOfficeRecordedPaymentAlert/);
  assert.match(read("netlify/functions/manager-payment-reconcile.mts"),/!owner\?\.active \|\| owner.mustChangePin \|\| !isOwner\(owner.role\)/);
});
