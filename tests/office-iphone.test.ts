import test from "node:test";
import assert from "node:assert/strict";
import {officeLine, incomingVoiceToken} from "../lib/office-iphone.ts";
test("an unconfigured number cannot route calls", () => {
  delete process.env.DCA_OFFICE_IPHONE_INBOUND_NUMBER;
  assert.equal(officeLine(), null);
});
test("iPhone grant allows incoming calls for the office identity only", () => {
  Object.assign(process.env, {DCA_OFFICE_IPHONE_INBOUND_NUMBER:"+12025550100", DCA_OFFICE_IPHONE_EMPLOYEE_ID:"8", TWILIO_ACCOUNT_SID:"AC"+"1".repeat(32), TWILIO_VOICE_API_KEY_SID:"SK"+"2".repeat(32),TWILIO_VOICE_API_KEY_SECRET:"test-only",TWILIO_IOS_PUSH_CREDENTIAL_SID:"CR"+"3".repeat(32)});
  const line=officeLine()!;
  const token=incomingVoiceToken(line.identity)!;
  const payload=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString());
  assert.deepEqual(payload.grants.voice.incoming,{allow:true});
  assert.equal(payload.grants.voice.outgoing,undefined);
  assert.equal(payload.grants.identity,"dca_office_8");
});
