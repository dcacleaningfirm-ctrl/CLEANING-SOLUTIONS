import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(file:string)=>readFileSync(new URL("../"+file,import.meta.url),"utf8");
const route=read("netlify/functions/manager-api.mts");
const manager=read("manager/manager.js");
const custom=route.slice(route.indexOf('if (path === "custom-charges" && method === "POST")'),route.indexOf("// --- What this app can collect"));
const pay=route.slice(route.indexOf("const jobPaymentsMatch"),route.indexOf("// --- Confirmations and receipts sent"));
test("identical custom tasks remain protected after any elapsed time and unresolved cancelled tasks remain locked",()=>{
  assert.doesNotMatch(custom,/Date\.now\(\)-30\*60\*1000|ne\(jobs\.status,"cancelled"\)/);
  assert.match(custom,/if \(pending \|\| prior\.status === "cancelled"\)/);
  assert.match(custom,/if \(prior\.status === "completed" \|\| confirmed\)/);
  assert.match(custom,/work-order or service date/);
  assert.match(custom,/normalizedPhone/);
  assert.ok(custom.indexOf("await rememberKey(job.id)")<custom.indexOf("collectInvoiceBalance"));
});
test("staff manual/card operation key is durable and immutable; duplicate manual exits before collection/alert",()=>{
  assert.match(pay,/!Number\.isSafeInteger\(amountCents\)/);
  assert.match(pay,/job_payment_key/);
  assert.match(pay,/same\.jobId!==jobId \|\| same\.message!==operationMarker/);
  assert.match(pay,/job-payment-key:/);
  assert.match(pay,/if \(same && !isCard\) \{/);
  assert.match(pay,/if \(!receipt\) return \{error:"The previous payment operation was corrected/);
  assert.match(pay,/priorManual/);
  assert.match(pay,/attempt\?\.status!=="failed"/);
  assert.ok(pay.indexOf('if ("duplicate" in reserved)')<pay.indexOf("queueOfficeRecordedPaymentAlert"));
  assert.match(pay,/retryableCardDecline:result\.status===400/);
});
test("shared invoice lock surrounds fresh balance, preflight conflict, and durable payment writes",()=>{
  const lock=pay.indexOf('pg_advisory_xact_lock');
  const fresh=pay.indexOf('const [job]',lock);
  const preflight=pay.indexOf('const cardPreflights',fresh);
  const balance=pay.indexOf('const balance = Math.max',preflight);
  const bounds=pay.indexOf('amountCents>balance',balance);
  const marker=pay.indexOf('kind:"job_payment_key",message:operationMarker',bounds);
  const payment=pay.indexOf('await tx.insert(payments)',marker);
  assert.ok(lock>=0&&fresh>lock&&preflight>fresh&&balance>preflight&&bounds>balance&&marker>bounds&&payment>marker);
  assert.match(pay,/eq\(payments\.status,"paid"\)/); // negative refunds are part of net paid
  assert.match(pay,/!attempt \|\| !\["paid","failed"\]\.includes\(attempt\.status\)/);
});
test("forms retain one operation key until confirmed decline; duplicate response never claims new payment",()=>{
  assert.match(manager,/if \(!form\.dataset\.paymentAttemptKey\) form\.dataset\.paymentAttemptKey = paymentAttemptKey\(\)/);
  assert.match(manager,/if \(!p\.paymentAttemptKey\) p\.paymentAttemptKey = paymentAttemptKey\(\)/);
  assert.match(manager,/idempotencyKey: p\.paymentAttemptKey/);
  assert.match(manager,/retryableCardDecline === true\) delete p\.paymentAttemptKey/);
  assert.match(manager,/Original payment already recorded/);
  assert.match(manager,/Needs verification/);
});
