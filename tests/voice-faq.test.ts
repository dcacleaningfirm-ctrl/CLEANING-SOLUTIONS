import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newVoiceCall,applyVoicePatch,spokenCallerName,fallbackVoiceTurn,quoteForVoiceState,STAIN_NOTICE,normalizeVoiceSpeech,masterAreaAnswer,nextVoiceQuestion,dryerPlacementChoice,DRYER_PLACEMENT_PROMPT,stateIsBookable} from "../lib/voice-agent.ts";
import {editVoiceCart,setVoiceCart,cartItems} from "../lib/voice-cart.ts";
import {voiceFaqAnswer} from "../lib/voice-faq.ts";
const seeded=()=>applyVoicePatch(newVoiceCall("CA"+"a".repeat(32),"+14045550101"),{customerName:"James Test",service:"carpet",carpetAreas:5,petTreatment:false});
test("bare and common ASR dryer phrases after carpet intro or quote append without replacing",()=>{
 for(const phrase of ["dryer vent cleaning","dryer event cleaning","drier vent cleaning","driver vent cleaning","dryer vents","clothes dryer duct cleaning","add dryer vent cleaning"]){
  let state=seeded();
  assert.deepEqual(cartItems(state),["carpet"]);
  const edit=editVoiceCart(state,phrase);assert.ok(edit,phrase);
  state=setVoiceCart(state,edit!,phrase);
  assert.deepEqual(cartItems(state),["carpet","dryer"],phrase);
  assert.equal(state.promotionCode,"FIVEDRY229");
  assert.equal(quoteForVoiceState({...state,cartReviewPending:false})?.totalCents,22900);
  assert.equal(state.confirmed,false);
 }
});
test("name step rejects service, random single words and fragmented punctuation, accepts explicit plausible name",()=>{
 const first=newVoiceCall("CA"+"a".repeat(32),"");
 const dryer=applyVoicePatch(first,{service:"dryer"},new Date(),"dryer vent cleaning");
 assert.equal(spokenCallerName(dryer,"dryer vent cleaning"),null);
 assert.equal(spokenCallerName(dryer,"Austin. James test."),null);
 assert.equal(spokenCallerName(dryer,"Austin"),null);
 assert.equal(spokenCallerName(dryer,"my name is James Test"),"James Test");
 assert.equal(fallbackVoiceTurn(first,"please clean my dryer","2026-12-29").customerName,undefined);
 assert.equal(spokenCallerName(first,"James Test"),null);
});
test("FAQ service scope, add-on, price and process replies leave existing cart untouched",()=>{
 const state=seeded(),snapshot=JSON.stringify(state);
 for(const [question,pattern] of [
 ["How do you clean dryer vent?",/accessible lint/],
 ["How much is dryer vent cleaning?",/200/],
 ["What are the add-ons for air duct cleaning?",/sanitizer/],
 ["What does carpet cleaning include?",/truck-mounted/],
 ["Do you clean upholstery?",/colorfastness/],
 ["How do you clean mattresses?",/seams/],
 ["How do you clean area rugs?",/backing/],
 ["How do you clean tile and grout?",/tile or stone/],
 ["How do you clean hardwood floors?",/finish/],
 ["How do you clean luxury furniture?",/colorfast-test/],
 ["How do you do move out cleaning?",/kitchen/],
 ["How do you treat mold?",/specialist remediation/],
 ["How do you handle flood cleanup?",/office/],
 ["How much HVAC tune-up?",/diagnostic/],
 ["How much pet odor treatment?",/65/],
 ["How do you handle carpet restoration?",/condition/],
 ["What services do you offer?",/carpet/],
 ["Are you available tomorrow?",/office confirms/],
 ] as const){const answer=voiceFaqAnswer(state,question);assert.ok(answer,question);assert.match(answer!,pattern,question);assert.equal(JSON.stringify(state),snapshot);}
 assert.equal(voiceFaqAnswer(state,"also add dryer vent cleaning"),null);
 assert.equal(voiceFaqAnswer(state,"can you add dryer vent cleaning"),null);
 assert.equal(voiceFaqAnswer(state,"yes"),null);
 assert.match(voiceFaqAnswer(state,"how do you clean carpet")||"",new RegExp(STAIN_NOTICE.replace(/\./g,"\\.")));
});
test("Ordinary FAQ and explicit name gate precede cart edits; compound requests are captured first",()=>{
 const route=readFileSync(new URL("../lib/voice-turn-core.ts",import.meta.url),"utf8");
 assert.ok(route.indexOf("const answer=voiceFaqAnswer")<route.indexOf("const edit=expectedDuctChoice"));
 assert.match(route,/const name=spokenCallerName\(state,utterance\)/);
 assert.match(route,/faqTurns:count/);
});

test("exact live carrier SpeechResult 'Yes. Dry event cleaning.' adds dryer, never accepts yes as order confirmation",()=>{
 const fixture={SpeechResult:"Yes. Dry event cleaning.",Confidence:"0.8533"};
 const confirmed={...seeded(),confirmed:true,cartReviewed:true,cartServices:["carpet" as const]};
 for(const raw of [fixture.SpeechResult,"dry event","dry event cleaning","yes. dry event cleaning."]){
  const spoken=normalizeVoiceSpeech(raw);
  assert.match(spoken,/dryer vent/i);
  const edit=editVoiceCart(confirmed,spoken);assert.ok(edit);
  const state=setVoiceCart(confirmed,edit!,spoken);
  assert.deepEqual(cartItems(state),["carpet","dryer"]);
  assert.equal(state.promotionCode,"FIVEDRY229");
  assert.equal(state.confirmed,false);
  assert.equal(state.cartReviewPending,true);
  assert.equal(quoteForVoiceState(state),null);
  assert.equal(quoteForVoiceState({...state,cartReviewPending:false})?.totalCents,22900);
 }
 const route=readFileSync(new URL("../lib/voice-turn-core.ts",import.meta.url),"utf8");
 assert.ok(route.indexOf("const edit=editVoiceCart")<route.indexOf("wasFinalConfirmation"));
});

test("exact three live utterances preserve both services and verify master-size before quoting",()=>{
 const transcript=[
  {SpeechResult:"I want 5 bedrooms, including the master bedroom. Also add dry event cleaner.",Confidence:"0.925"},
  {SpeechResult:"Drive event cleaner.",Confidence:"0.836"},
  {SpeechResult:"Yes. Dry event cleaning.",Confidence:"0.8533"}
 ];
 let state=seeded();
 for(const entry of transcript){
  const speech=normalizeVoiceSpeech(entry.SpeechResult);
  assert.match(speech,/dryer vent cleaning/i);
  const edit=editVoiceCart(state,speech);assert.ok(edit);
  state=setVoiceCart(state,edit!,speech);
  assert.deepEqual(cartItems(state),["carpet","dryer"]);
  assert.equal(state.confirmed,false);
  assert.equal(state.cartReviewPending,true);
  assert.equal(state.bedroomCount,5);
  assert.equal(state.masterSizePending,true);
  assert.equal(state.carpetAreas,null);
  assert.equal(quoteForVoiceState(state),null);
 }
 state={...state,cartReviewPending:false,cartReviewed:true};
 assert.match(nextVoiceQuestion(state)||"",/standard room up to 250 square feet/);
 assert.equal(masterAreaAnswer(state,"yes"),null);
 const standard=applyVoicePatch(state,{carpetAreas:masterAreaAnswer(state,"standard")!},new Date(),"standard");
 assert.equal(standard.carpetAreas,5);assert.equal(standard.masterSizePending,false);
 assert.equal(quoteForVoiceState(standard)?.totalCents,22900);
 const large=applyVoicePatch(state,{carpetAreas:masterAreaAnswer(state,"large")!},new Date(),"large");
 assert.equal(large.carpetAreas,6);assert.equal(large.masterSizePending,false);
 assert.equal(quoteForVoiceState(large),null);
 assert.equal(nextVoiceQuestion(large),null);
 assert.deepEqual(cartItems(large),["carpet","dryer"]);
});

test("dryer placement asks standalone vs same-order add-on, never stacks or books unpriced add-on",()=>{
 let s=applyVoicePatch(newVoiceCall("CA"+"a".repeat(32),""),{service:"dryer"},new Date(),"dryer vent cleaning");
 const prompt=nextVoiceQuestion(s)||"";assert.equal(prompt,DRYER_PLACEMENT_PROMPT);
 for(const price of ["175","25","200","40","60","no second environmental fee","Repairs and parts are not included in either cleaning rate","roof or unusual access","cannot be stacked"])assert.ok(prompt.toLowerCase().includes(price.toLowerCase()),price);
 assert.match(voiceFaqAnswer(s,"how much is dryer vent cleaning")||"",/Repairs and parts are not included in either cleaning rate/);
 assert.equal(dryerPlacementChoice("yes"),null);
 let standalone=applyVoicePatch(s,{},new Date(),"standalone");
 assert.equal(standalone.dryerPlacement,"standalone");
 assert.equal(quoteForVoiceState(standalone)?.totalCents,20000);
 assert.equal(quoteForVoiceState(standalone)?.depositCents,4000);
 const addon=applyVoicePatch(s,{},new Date(),"add-on");
 assert.equal(addon.dryerPlacement,"addon");assert.equal(quoteForVoiceState(addon),null);
 assert.equal(stateIsBookable(addon),false);
 assert.match(nextVoiceQuestion(addon)||"",/other cleaning service/);
 const edit=editVoiceCart(addon,"air duct cleaning");assert.ok(edit);
 const combo=setVoiceCart(addon,edit!,"air duct cleaning");
 assert.equal(combo.dryerPlacement,"addon");
 assert.equal(quoteForVoiceState({...combo,cartReviewPending:false})?.totalCents,52500);
 assert.match(quoteForVoiceState({...combo,cartReviewPending:false})?.promotion.summary||"",/one standard accessible dryer vent/i);
});
