import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../netlify/functions/office-iphone-status.mts", import.meta.url),"utf8");
const voice = readFileSync(new URL("../lib/twilio-voice.ts", import.meta.url),"utf8");
const clean = stripTypeScriptTypes(source).replace(/^import .*;\n/gm, "")
  .replace("export default async", "return async").replace(/^export const config .*;\n?/gm, "").replace("export const", "const");
const begin = voice.indexOf("export function publicWebhookUrl");
const end = voice.indexOf("\nexport ", voice.indexOf("export function validTwilioSignature",begin)+1);
const helpers = stripTypeScriptTypes(voice.slice(begin,end < 0 ? undefined : end)).replace(/\bexport /g,"");
const token = "synthetic-secret", account = "AC" + "1".repeat(32);
const url = "https://pilot.example.test/api/office-iphone-status";
const parent = "CA" + "2".repeat(32), child = "CA" + "3".repeat(32);
const rows = new Map();
let enabled = "1", fail = false;

const handler = new Function("getDeployStore", "officeLine", "process", "crypto", helpers + "\n" + clean)(
  () => ({ async setJSON(key, value, flags) {
    assert.equal(flags.onlyIfNew, true);
    if (fail) throw Error("simulated storage failure");
    if (!rows.has(key)) rows.set(key, value);
  }}),
  () => ({identity:"dca_office_1"}),
  {env:{get DCA_OFFICE_IPHONE_LOG_OUTCOMES() {return enabled;},TWILIO_ACCOUNT_SID:account,TWILIO_AUTH_TOKEN:token}},
  await import("node:crypto")
);
function req(fields = {}, signed = true) {
  const params = new URLSearchParams({
    AccountSid:account,To:"client:dca_office_1",Direction:"outbound-dial",CallbackSource:"call-progress-events",
    ParentCallSid:parent,CallSid:child,CallStatus:"completed",From:"+12025550100", ...fields,
  });
  const form = [...params.entries()].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
  const signature = createHmac("sha1",token).update(url + form.map(([k,v]) => k+v).join("")).digest("base64");
  return new Request(url,{method:"POST",headers:{"x-twilio-signature":signed ? signature : "invalid"},body:params});
}
test("flag off and forged signature cannot write",async()=>{
  enabled = ""; assert.equal((await handler(req())).status,404);
  enabled = "1"; assert.equal((await handler(req({},false))).status,403);
  assert.equal(rows.size,0);
});
test("scope prevents unrelated signed events and nonfinal events",async()=>{
  assert.equal((await handler(req({To:"client:dca_office_8"}))).status,403);
  assert.equal((await handler(req({CallStatus:"in-progress"}))).status,204);
  assert.equal(rows.size,0);
});
test("valid terminal outcomes and replays are idempotent and omit caller data",async()=>{
  assert.equal((await handler(req())).status,204);
  assert.equal((await handler(req())).status,204);
  assert.equal((await handler(req({CallStatus:"no-answer"}))).status,204);
  assert.equal(rows.size,1);
  assert.equal(rows.get("outcomes/"+parent).outcome,"answered");
  assert.deepEqual(Object.keys(rows.get("outcomes/"+parent)).sort(),["leg","outcome","recordedAt","status"]);
  const next = "CA"+"4".repeat(32);
  assert.equal((await handler(req({ParentCallSid:next,CallStatus:"no-answer"}))).status,204);
  assert.equal(rows.get("outcomes/"+next).outcome,"missed");
});
test("storage failure returns 503, not a false success",async()=>{
  fail = true;
  assert.equal((await handler(req())).status,503);
});
