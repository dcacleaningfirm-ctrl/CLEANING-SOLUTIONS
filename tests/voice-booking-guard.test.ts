import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {reserveVoiceBooking,dispatchReservedSms} from "../lib/voice-booking-guard.ts";
test("simultaneous CallSid claims admit only one booking and remain claimed after unknown completion",async()=>{
  const claims=new Set<string>(); const sid="CA"+"a".repeat(32);
  const claim=async(key:string)=>{if(claims.has(key))return false;claims.add(key);return true;};
  const result=await Promise.all(Array.from({length:12},()=>reserveVoiceBooking(sid,claim)));
  assert.equal(result.filter(Boolean).length,1);
  assert.equal(await reserveVoiceBooking(sid.toUpperCase(),claim),false);
  assert.equal(await reserveVoiceBooking("invalid",claim),false);
});
test("SMS reserves before provider contact, fails closed on ambiguity or logging error, never retries",async()=>{
  for(const scenario of ["ok","provider_fail","missing_sid","exception","record_fail","reserve_fail"]){
    const actions:string[]=[];const result=await dispatchReservedSms({
      reserve:async()=>{actions.push("reserve");if(scenario==="reserve_fail")throw Error();return 1;},
      send:async()=>{actions.push("send");if(scenario==="exception")throw Error();return {ok:scenario!=="provider_fail",provider:"twilio",providerRef:scenario==="missing_sid"?null:"SMmock",error:null};},
      record:async(id,r)=>{actions.push("record");assert.equal(id,1);if(scenario==="record_fail")throw Error();assert.equal(r.ok,scenario==="ok");}
    });
    assert.equal(result.ok,scenario==="ok");assert.equal(actions[0],"reserve");assert.equal(actions.filter(a=>a==="send").length,scenario==="reserve_fail"?0:1);
  }
});
test("booking claims precede intake, serial calendar check precedes atomic job link, provider messaging follows commit",()=>{
  const source=readFileSync(new URL("../lib/voice-booking.ts",import.meta.url),"utf8");
  const body=source.slice(source.indexOf("export async function bookVoiceAppointment"));
  assert.ok(body.indexOf("await reserveVoiceBooking")<body.indexOf("await ingestLead"));
  assert.match(body,/onlyIfNew:true/);
  const tx=body.indexOf("db.transaction");
  assert.ok(tx<body.indexOf("pg_advisory_xact_lock") && body.indexOf("pg_advisory_xact_lock")<body.indexOf("checkVoiceAvailability(state,tx)"));
  assert.match(body,/await tx.insert\(jobs\)/);assert.match(body,/await tx.update\(leads\)/);assert.match(body,/await tx.insert\(jobItems\)/);
  assert.ok(body.indexOf("if(!reserved)")<body.indexOf("await ensureVoicePaymentLink"));
  const route=readFileSync(new URL("../netlify/functions/voice-turn.mts",import.meta.url),"utf8");
  assert.match(route,/!booked.customerSms\?\.ok \|\| !booked.officeSms\?\.ok/);
  assert.match(route,/booked.officeReview/);
});
