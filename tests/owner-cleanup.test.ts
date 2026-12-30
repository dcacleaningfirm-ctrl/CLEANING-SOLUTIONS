import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function text(path: string) {
  return readFile(new URL(path, root), "utf8");
}

test("owner cleanup API is owner-only and requires explicit confirmation", async () => {
  const api = await text("netlify/functions/manager-cleanup.mts");
  assert.match(api, /isOwner\(session\.role\)/);
  assert.match(api, /DELETE TEST DATA/);
  assert.match(api, /ALLOWED_TYPES.*lead.*job.*payment.*customer/s);
  assert.match(api, /path:\s*"\/api\/manager-cleanup"/);
});

test("job and payment cleanup remove false revenue attribution", async () => {
  const api = await text("netlify/functions/manager-cleanup.mts");
  assert.match(api, /campaignRecipients/);
  assert.match(api, /revenueCents:\s*0/);
  assert.match(api, /paidRevenueForJob/);
  assert.match(api, /tx\.delete\(payments\)/);
  assert.match(api, /tx\.delete\(jobs\)/);
});

test("owner cleanup control loads on every manager view", async () => {
  const html = await text("manager/index.html");
  const client = await text("manager/owner-cleanup.js");
  assert.match(html, /owner-cleanup\.js\?v=\d+/);
  assert.match(client, /document\.querySelectorAll\("\.view"\)/);
  assert.match(client, /Delete test \/ false data/);
  assert.match(client, /Deleting a PAYMENT RECORD does NOT refund a real Clover charge/);
});

test("cleanup guards Clover capture, refunds and uncertain attempts under shared job lock",async()=>{
  const api=await text("netlify/functions/manager-cleanup.mts");
  assert.match(api,/CLOVER_HISTORY.*"clover".*"clover_invoice".*"clover_refund"/);
  assert.match(api,/pg_advisory_xact_lock\(hashtext\(\$\{"invoice-payment:" \+ jobId\}\)\)/);
  assert.match(api,/custom_charge_reservation","custom_charge_key"/);
  assert.ok(api.includes("async function clearJob(tx: any, jobId: number) {\n  await lockTestJob(tx, jobId)"));
  assert.match(api,/await lockPaymentJob\(tx,payment.jobId\)/);
  assert.match(api,/if\(error instanceof ProtectedPaymentHistory\).*status:409/);
  assert.match(api,/account.mustChangePin \|\| !isOwner\(account.role\)/);
});

test("paid manual tender correction permits settled Clover history without deleting processor records or notifying", async () => {
  const api = await text("netlify/functions/manager-cleanup.mts");
  const correction = api.slice(api.indexOf("async function clearPayment"),api.indexOf("async function clearCustomer"));
  assert.match(api, /MANUAL_TENDERS = new Set\(\["cash","check","ach","zelle","cashapp","venmo","paypal"\]\)/);
  assert.match(api, /payment.provider === "manual" && payment.providerRef === null/);
  assert.match(api, /payment.status === "paid" && payment.amountCents > 0/);
  assert.match(correction, /if\(CLOVER_HISTORY.includes\(locked.provider\)\) throw/);
  assert.match(correction, /if\(isUnreceivedManualTender\(locked\)\) \{\s*await assertNoUnsettledCardOperation/);
  assert.match(correction, /else \{\s*await assertNoProtectedPaymentHistory/);
  assert.match(api, /inArray\(payments.status,\["processing","unknown"\]\)/);
  assert.match(api, /if\(!attempt \|\| !\["paid","failed"\]\.includes\(attempt.status\)\)/);
  assert.match(correction, /tx.delete\(payments\).where\(eq\(payments.id, paymentId\)\)/);
  assert.match(correction, /insert\(jobEvents\).*kind:"note"/s);
  assert.match(correction, /remainingRevenue = await paidRevenueForJob/);
  assert.doesNotMatch(correction, /delete\(jobs\)|delete\(jobEvents\)|update\(jobs\)|sendSms|sendEmail|refund\(/);
});
