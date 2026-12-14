import test from "node:test";
import assert from "node:assert/strict";
import { trackPhonePushAttempt } from "../lib/phone-push-failure.ts";

test("provider acceptance does not add a failed alert", async () => {
  let records = 0;
  const result = await trackPhonePushAttempt(async () => {}, async () => { records++; }, () => {});
  assert.equal(result, null);
  assert.equal(records, 0);
});

for (const statusCode of [404, 410]) {
  test("expired device adds a reconnect failure for HTTP " + statusCode, async () => {
    const records: unknown[] = [];
    const result = await trackPhonePushAttempt(async () => { throw { statusCode }; },
      async row => { records.push(row); }, () => {});
    assert.equal(result?.expired, true);
    assert.match(result!.reason, /^Reconnect phone:/);
    assert.deepEqual(records, [result]);
  });
}

test("temporary provider rejection does not remove the device", async () => {
  const result = await trackPhonePushAttempt(async () => { throw { statusCode: 503, body: "sensitive provider data" }; },
    async () => {}, () => {});
  assert.equal(result?.expired, false);
  assert.match(result!.reason, /HTTP 503/);
  assert.doesNotMatch(result!.reason, /sensitive/);
});

test("unconfirmed delivery is recorded without exposing the raw error", async () => {
  const records: unknown[] = [];
  const result = await trackPhonePushAttempt(async () => { throw new Error("sensitive endpoint"); },
    async failure => { records.push(failure); }, () => {});
  assert.equal(result?.expired, false);
  assert.match(result!.reason, /did not confirm acceptance/);
  assert.deepEqual(records, [result]);
});

test("a telemetry write failure does not change the expired outcome", async () => {
  let warnings = 0;
  const result = await trackPhonePushAttempt(async () => { throw { statusCode: 410 }; },
    async () => { throw Error("database offline"); }, () => { warnings++; });
  assert.equal(result?.expired, true);
  assert.equal(warnings, 1);
});
