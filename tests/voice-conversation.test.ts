import test from "node:test";
import assert from "node:assert/strict";
import {handleVoiceTurn,type VoiceTurnDependencies} from "../lib/voice-turn-core.ts";
import {newVoiceCall,fallbackVoiceTurn,stateIsBookable,quoteForVoiceState,appointmentTimeLabel,type VoiceCallState} from "../lib/voice-agent.ts";
import {cartItems} from "../lib/voice-cart.ts";
const sid="CA"+"1".repeat(32),caller="+14045550101";
function simulation(){
 let state:VoiceCallState|null=newVoiceCall(sid,caller);
 let finalState:VoiceCallState|null=null;
 let bookingCount=0,calendarCount=0,modelCount=0;
 const deps:VoiceTurnDependencies={
  store:{get:async()=>state?structuredClone(state):null,setJSON:async(_key,value)=>{state=structuredClone(value);},delete:async()=>{state=null;}},
  capture:(value)=>{finalState=structuredClone(value);},
  extractVoiceTurn:async({state,utterance,today})=>{modelCount++;return fallbackVoiceTurn(state,utterance,today);},
  checkVoiceAvailability:async(s)=>{calendarCount++;assert.equal(s.requestedMinute,615);return {available:true,at:new Date(),durationMinutes:180};},
  voiceCalendarAlternatives:async()=>[],
  bookVoiceAppointment:async(s)=>{bookingCount++;assert.equal(stateIsBookable(s),true);return {ok:false,reason:"Mock booking intercepted",officeReview:true};},
  voiceDepositPaid:async()=>false
 };
 return {get state(){return state},get finalState(){return finalState},get bookingCount(){return bookingCount},get calendarCount(){return calendarCount},get modelCount(){return modelCount},
  async say(words:string,confidence="0.95"){const response=await handleVoiceTurn(new URLSearchParams({CallSid:sid,From:caller,SpeechResult:words,Confidence:confidence}),deps);return response.text();}};
}
test("exact five-turn carrier replay captures compound order, answers scope and total, then advances naturally",async()=>{
 const sim=simulation();
 let reply=await sim.say("5 room. Plus Drive event cleaning. What's included?",".8798");
 assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);
 assert.equal(sim.state!.carpetAreas,5);
 assert.match(reply,/\$229\.00/);assert.match(reply,/\$45\.80/);assert.match(reply,/fiber rinse and deodorizer/);
 reply=await sim.say("5 room. Carpet cleaning. Plus dryer vent cleaning.",".7882");
 assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);assert.equal(sim.state!.carpetAreas,5);
 assert.match(reply,/already on your list/);
 reply=await sim.say("What's included?",".9683");
 assert.match(reply,/five standard carpeted areas/);assert.match(reply,/\$229\.00/);
 reply=await sim.say("Request preferred appointment time.",".9108");
 assert.match(reply,/first and last name/);assert.equal(sim.state!.cartReviewPending,false);
 reply=await sim.say("Purse.",".1648");
 assert.equal(sim.state?.customerName,null);assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
 assert.match(reply,/did not hear/);
});
test("full actual handler advances one bundled booking through contact, exact time, calendar and explicit confirmation",async()=>{
 const sim=simulation();
 let reply=await sim.say("5 room carpet cleaning plus dryer vent cleaning");
 assert.match(reply,/\$229\.00/);assert.equal(sim.state?.confirmed,false);
 reply=await sim.say("No, that's all.");assert.match(reply,/first and last name/);
 reply=await sim.say("James Test");assert.match(reply,/pet enzyme/);
 reply=await sim.say("No");assert.match(reply,/standard safely accessible dryer vent/);
 reply=await sim.say("Yes");assert.match(reply,/specific date/);
 reply=await sim.say("tomorrow");assert.match(reply,/What time/);
 reply=await sim.say("10:15 AM");assert.match(reply,/ZIP code/);
 reply=await sim.say("30303");assert.match(reply,/street address/);
 reply=await sim.say("1 Fictional Street");assert.match(reply,/city/);
 reply=await sim.say("Atlanta");assert.match(reply,/callback number/);
 reply=await sim.say("yes");assert.match(reply,/how did you hear/);
 reply=await sim.say("Google Maps");assert.match(reply,/\$229\.00/);assert.match(reply,/\$45\.80/);assert.match(reply,/10:15 AM/);assert.match(reply,/All stains and dye to fabrics are not guaranteed to be removed from all materials/);
 assert.equal(sim.calendarCount,1);assert.equal(sim.bookingCount,0);assert.equal(sim.state!.confirmed,false);
 assert.equal(appointmentTimeLabel(sim.state!),"10:15 AM");
 reply=await sim.say("Yes, that's correct.");assert.equal(sim.bookingCount,1);assert.match(reply,/Mock booking intercepted/);
 assert.equal(sim.state,null);
});
test("standalone dryer answers, ambiguous yes and repeat protection: no charge without final readback",async()=>{
 const sim=simulation();
 let reply=await sim.say("dryer vent cleaning");
 assert.match(reply,/175 dollars/);
 reply=await sim.say("yes");assert.equal(sim.state?.dryerPlacement,undefined);
 reply=await sim.say("standalone");assert.match(reply,/first and last name/);assert.equal(sim.state!.dryerPlacement,"standalone");
 reply=await sim.say("James Test");
 assert.match(reply,/standard safely accessible dryer vent/);
 reply=await sim.say("yes");assert.match(reply,/\$200\.00/);assert.match(reply,/\$40\.00/);
 reply=await sim.say("no more to add");assert.match(reply,/specific date/);
 assert.equal(sim.bookingCount,0);
});
test("same service repeats and vague patches cannot loop forever",async()=>{
 const sim=simulation();
 await sim.say("carpet cleaning plus dryer vent cleaning");
 await sim.say("carpet cleaning plus dryer vent cleaning");
 const reply=await sim.say("carpet cleaning plus dryer vent cleaning");
 assert.match(reply,/<Dial/);assert.equal(sim.bookingCount,0);
});

test("duct sanitizer option and dryer add-on choice remain distinct and move forward rather than re-open the cart",async()=>{
 const duct=simulation();
 let reply=await duct.say("air duct cleaning");
 assert.match(reply,/first and last name/);
 reply=await duct.say("James Test");assert.match(reply,/349 dollars/);
 reply=await duct.say("air ducts with sanitizer");
 assert.match(reply,/one residential HVAC system/);assert.equal(duct.state?.promotionCode,"DUCT349");
 reply=await duct.say("Yes, that's correct.");assert.match(reply,/\$349\.00/);assert.match(reply,/\$69\.80/);
 assert.equal(duct.bookingCount,0);
 const add=simulation();
 reply=await add.say("dryer vent cleaning");assert.match(reply,/only service/);
 reply=await add.say("add-on");assert.match(reply,/other cleaning service/);
 reply=await add.say("air duct cleaning");assert.match(reply,/\$525\.00/);assert.match(reply,/\$105\.00/);
 assert.deepEqual(cartItems(add.state!),["dryer","duct"]);
 reply=await add.say("No more");assert.match(reply,/first and last name/);
 assert.equal(add.bookingCount,0);
});
