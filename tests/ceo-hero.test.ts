import test from "node:test";
import assert from "node:assert/strict";
import {settings, payload, deliver} from "../lib/ceo-hero.mjs";

test("disabled by default, separate test and live jobs, stable event on retry", async () => {
  assert.equal(settings({}), null);
  const cfg = settings({ CEO_HERO_MODE: "test", CEO_HERO_TEST_JOB_ID: "42",
    CEO_HERO_START_AT: "2026-12-02T00:00:00Z", CEO_HERO_WEBHOOK_URL: "https://example.invalid/mock",
    CEO_HERO_SECRET: "fixture" });
  const job = {id:42, status:"completed", completedAt:new Date("2026-12-02T12:00:00Z"), serviceType:"Carpet"};
  const customer = {name:"Sample De La Cruz", city:" Atlanta ", phone:"4045550123", smsConsentStatus:"granted"};
  const body = payload(cfg, job, customer);
  assert.equal(body.test, true);
  assert.equal(body.first_name, "Test");
  assert.equal(body.last_name, "Customer");
  assert.equal(body.phone, "+14045550100");
  assert.equal(body.city, "Atlanta");
  assert.equal(payload(cfg, {...job,id:43}, customer), null);
  assert.equal(payload(cfg, {...job,status:"scheduled"}, customer), null);
  const ids = [];
  for (const status of [503,200]) {
    const ok = await deliver(cfg, body, async (_, init) => {
      assert.equal(init.method,"POST");
      assert.equal(init.headers["Content-Type"],"application/json");
      ids.push(JSON.parse(init.body).event_id);
      return new Response(null,{status});
    });
    assert.equal(ok,status === 200);
  }
  assert.deepEqual(ids, ["dca-job-42-complete","dca-job-42-complete"]);
  const live = {...cfg, mode:"live"};
  assert.equal(payload(live,job,customer),null);
  const next = {...job,id:43};
  const liveBody = payload(live, next, customer);
  assert.equal(liveBody.last_name, "De La Cruz");
  assert.equal(liveBody.city, "Atlanta");
  assert.equal(liveBody.phone, "+14045550123");
  const emailOnlyBody = payload(live, next, {
    ...customer, name: "Sample", city: " ", smsOptedOutAt: new Date(),
    email: "customer@example.invalid", emailConsentStatus: "granted"
  });
  assert.equal(emailOnlyBody.email, "customer@example.invalid");
  assert.equal(emailOnlyBody.phone, undefined);
  assert.equal(emailOnlyBody.last_name, undefined);
  assert.equal(emailOnlyBody.city, undefined);
  assert.equal(payload(live,next,{...customer,smsOptedOutAt:new Date()}),null);
  assert.equal(payload(live,{...next,completedAt:new Date(0)},customer),null);
});
