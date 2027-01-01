import test from "node:test";
import assert from "node:assert/strict";
import {handleVoiceTurn,type VoiceTurnDependencies} from "../lib/voice-turn-core.ts";
import {newVoiceCall,fallbackVoiceTurn,stateIsBookable,quoteForVoiceState,appointmentTimeLabel,nextVoiceQuestion,SHACOLE_NUMBER,type VoiceCallState} from "../lib/voice-agent.ts";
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
  async press(digits:string){const response=await handleVoiceTurn(new URLSearchParams({CallSid:sid,From:caller,Digits:digits}),deps);return response.text();},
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
 reply=await sim.say("Yes");assert.match(reply,/ready to book/);reply=await sim.say("book service");assert.match(reply,/specific date/);
 reply=await sim.say("tomorrow");assert.match(reply,/What time/);
 reply=await sim.say("10:15 AM");assert.match(reply,/ZIP code/);
 reply=await sim.say("30303");assert.match(reply,/three, zero, three, zero, three/);reply=await sim.say("yes");assert.match(reply,/street address/);
 reply=await sim.say("1 Fictional Street");assert.match(reply,/street number one/);reply=await sim.say("yes");assert.match(reply,/city/);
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
 reply=await sim.say("no more to add");assert.match(reply,/ready to book/);reply=await sim.say("book service");assert.match(reply,/specific date/);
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

test("exact latest carrier replay: empty speech, five rooms, also, dryer back cleaner, ambiguous reply",async()=>{
 const sim=simulation();
 let reply=await sim.say("");
 assert.match(reply,/I did not hear/);assert.match(reply,/hints="[^"]*dryer vent cleaning/);assert.match(reply,/speechTimeout="3"/);
 reply=await sim.say("5 room. Carpet cleaning.",".8197944");
 assert.equal(sim.state?.carpetAreas,5);assert.match(reply,/first and last name/);assert.match(reply,/hints="[^"]*dryer vent cleaning/);
 reply=await sim.say("Also.",".7362059");
 assert.match(reply,/What additional service/);assert.equal(sim.state?.awaitingCartItem,true);assert.equal(sim.state?.cartUncertain,false);
 reply=await sim.say("Add dryer back cleaner.",".48040852");
 assert.match(reply,/Did you mean dryer vent cleaning as an add-on/);assert.doesNotMatch(reply,/already on your list/);
 assert.deepEqual(cartItems(sim.state!),["carpet"]);assert.equal(sim.state?.pendingDryerClarification,true);assert.equal(sim.state?.carpetAreas,5);
 assert.equal(quoteForVoiceState(sim.state!),null);
 reply=await sim.say("I don't have.",".530812");assert.match(reply,/Did you mean dryer vent cleaning as an add-on/);assert.doesNotMatch(reply,/<Dial/);
 assert.deepEqual(cartItems(sim.state!),["carpet"]);
 reply=await sim.say("Yes.",".95");assert.match(reply,/\$229\.00/);assert.match(reply,/\$45\.80/);
 assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);assert.equal(sim.state?.carpetAreas,5);assert.equal(sim.state?.confirmed,false);
 reply=await sim.say("Done");assert.match(reply,/first and last name/);assert.equal(sim.bookingCount,0);
});
test("uncertain add-on hypotheses require confirmation and never silently mutate or transfer after first ambiguity",async()=>{
 for(const phrase of ["add dryer back cleaner","add drier bank cleaning","dryer went cleaning","dryer cleaning","add driver bent cleaner","add dry vent cleaning"]){
  const sim=simulation();await sim.say("5 room carpet cleaning");
  let reply=await sim.say(phrase,".58");
  assert.match(reply,/Did you mean dryer vent cleaning as an add-on/,phrase);assert.deepEqual(cartItems(sim.state!),["carpet"]);
  reply=await sim.say("No");assert.doesNotMatch(reply,/<Dial/);assert.deepEqual(cartItems(sim.state!),["carpet"]);
  assert.equal(sim.state?.pendingDryerClarification,false);assert.equal(sim.bookingCount,0);
 }
 const unknown=simulation();await unknown.say("5 room carpet cleaning");
 const result=await unknown.say("add piano cleaning");
 assert.match(result,/What additional service/);assert.doesNotMatch(result,/already on your list/);
 assert.equal(unknown.state?.cartUncertain,false);assert.deepEqual(cartItems(unknown.state!),["carpet"]);
});
test("ambiguous clarification retries are bounded and clear dryer speech is accepted once",async()=>{
 const sim=simulation();await sim.say("5 room carpet cleaning");
 await sim.say("add dryer back cleaner",".48");
 let reply=await sim.say("maybe");assert.doesNotMatch(reply,/<Dial/);
 reply=await sim.say("maybe");assert.match(reply,/<Dial/);assert.equal(sim.bookingCount,0);
 const clean=simulation();await clean.say("5 room carpet cleaning");
 await clean.say("also");reply=await clean.say("dryer vent cleaning");
 assert.deepEqual(cartItems(clean.state!),["carpet","dryer"]);assert.match(reply,/\$229\.00/);
 assert.equal(clean.bookingCount,0);
});
test("unsupported dryer repair is not converted to cleaning and initial compound ambiguity stays unquoted",async()=>{
 const standalone=simulation();let reply=await standalone.say("dryer back cleaning",".6");
 assert.match(reply,/Did you mean dryer vent cleaning/);assert.equal(standalone.state?.service,null);
 reply=await standalone.say("yes");assert.match(reply,/only service/);assert.equal(standalone.state?.service,"dryer");
 assert.equal(standalone.bookingCount,0);
 const repair=simulation();reply=await repair.say("dryer back repair",".6");assert.doesNotMatch(reply,/Did you mean dryer vent cleaning/);assert.doesNotMatch(reply,/\$200\.00/);assert.equal(repair.bookingCount,0);
 const combo=simulation();reply=await combo.say("5 room carpet cleaning plus dryer back cleaner",".7");
 assert.match(reply,/Did you mean dryer vent cleaning as an add-on/);assert.equal(combo.state?.carpetAreas,5);assert.deepEqual(cartItems(combo.state!),["carpet"]);
});
test("carpet advice asks condition before any service selection and books the eligible deep package only after explicit consent and readback",async()=>{
 const sim=simulation();
 let reply=await sim.say("How do you know if you need deep cleaning instead steam cleaning?");
 assert.match(reply,/Routine or lightly soiled carpet/);assert.match(reply,/embedded soil/);assert.match(reply,/separate enzyme treatment/);assert.match(reply,/All stains and dye to fabrics are not guaranteed to be removed from all materials/);
 assert.match(reply,/How is the carpet now/);assert.equal(sim.state?.service,null);
 reply=await sim.say("Heavy traffic lanes and embedded dirt");
 assert.match(reply,/recommend reviewing deep cleaning/);assert.match(reply,/\$259\.00/);assert.match(reply,/\$51\.80/);assert.equal(sim.state?.service,null);
 reply=await sim.say("Yes, add deep cleaning");assert.match(reply,/Deep cleaning with shampoo requested/);
 assert.equal(sim.state?.requestedFiveRoomOffer,"FIVEDEEP");assert.equal(sim.state?.confirmed,false);assert.equal(sim.bookingCount,0);
 reply=await sim.say("done");assert.match(reply,/first and last name/);
 reply=await sim.say("James Test");assert.match(reply,/How many carpeted/);
 reply=await sim.say("five rooms");assert.match(reply,/one residential address/);
 assert.equal(sim.state?.promotionCode,"FIVEDEEP");
 reply=await sim.say("yes");assert.match(reply,/ready to book/);reply=await sim.say("book service");assert.match(reply,/specific date/);
 reply=await sim.say("tomorrow");assert.match(reply,/What time/);
 reply=await sim.say("10:15 AM");assert.match(reply,/ZIP/);
 reply=await sim.say("30303");assert.match(reply,/three, zero, three, zero, three/);reply=await sim.say("yes");assert.match(reply,/street address/);
 reply=await sim.say("1 Fictional Street");assert.match(reply,/street number one/);reply=await sim.say("yes");assert.match(reply,/city/);
 reply=await sim.say("Atlanta");assert.match(reply,/callback/);
 reply=await sim.say("yes");assert.match(reply,/how did you hear/);
 reply=await sim.say("skip");assert.match(reply,/\$259\.00/);assert.match(reply,/\$51\.80/);
 assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,1);
 assert.equal(quoteForVoiceState(sim.state!)?.totalCents,25900);
 reply=await sim.say("Yes, that's correct.");assert.equal(sim.bookingCount,1);assert.match(reply,/Mock booking intercepted/);
});
test("advice interruption during existing carpet plus dryer cart never stacks or changes scope until explicit yes",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning plus dryer vent cleaning");
 let reply=await sim.say("What's the difference between steam and deep cleaning?");
 assert.match(reply,/How is the carpet now/);assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);
 reply=await sim.say("High traffic and very dirty");
 assert.match(reply,/\$259\.00/);assert.match(reply,/does not price your existing additional services/);assert.equal(sim.state?.promotionCode,"FIVEDRY229");assert.equal(sim.bookingCount,0);
 reply=await sim.say("no");assert.match(reply,/\$229\.00/);assert.equal(sim.state?.promotionCode,"FIVEDRY229");assert.equal(sim.state?.carpetAdvice,undefined);
 await sim.say("Should I get deep cleaning instead of steam?");
 await sim.say("Greasy buildup");
 reply=await sim.say("yes");assert.match(reply,/Deep cleaning with shampoo requested/);assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);assert.equal(sim.state?.quoteOnly,true);assert.equal(quoteForVoiceState(sim.state!),null);assert.equal(sim.bookingCount,0);
 assert.doesNotMatch(reply,/\$304\.00|\$319\.00|\$364\.00/);
});
test("deep plus pet is a single approved package, and light soil with pet odor is separate office assessment",async()=>{
 const sim=simulation();await sim.say("5 rooms carpet cleaning");
 await sim.say("How do I know if I need deep cleaning instead of steam?");
 let reply=await sim.say("heavy traffic and pet urine");
 assert.match(reply,/\$319\.00/);assert.match(reply,/\$63\.80/);assert.equal(sim.state?.promotionCode,"FIVESTEAM");
 await sim.say("yes");assert.equal(sim.state?.promotionCode,"FIVEPET");assert.equal(sim.state?.petTreatment,false);
 const quote=quoteForVoiceState({...sim.state!,cartReviewPending:false});assert.equal(quote?.totalCents,31900);assert.equal(quote?.items.length,2);
 assert.equal(sim.bookingCount,0);
 const pet=simulation();await pet.say("5 rooms carpet cleaning");
 await pet.say("How do I know if I need deep cleaning?");
 reply=await pet.say("light soil but pet urine");assert.match(reply,/separate assessment/);assert.match(reply,/\$65/);assert.equal(pet.state?.promotionCode,"FIVESTEAM");
 await pet.say("yes");assert.equal(pet.state?.quoteOnly,true);assert.equal(pet.state?.carpetTreatmentRequested,"pet_review");assert.equal(quoteForVoiceState(pet.state!),null);assert.equal(pet.bookingCount,0);
});
test("routine advice decline resumes existing name prompt, ambiguity and severe condition do not force transfer",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning");
 let reply=await sim.say("Should I deep clean or steam clean?");
 assert.match(reply,/How is the carpet now/);
 reply=await sim.say("Routine light soil and no pet urine");assert.match(reply,/\$184\.00/);assert.match(reply,/\$36\.80/);
 reply=await sim.say("no");assert.match(reply,/first and last name/);assert.equal(sim.state?.carpetAreas,5);
 await sim.say("How do I know if I need deep cleaning?");
 reply=await sim.say("not sure");assert.match(reply,/cannot reliably recommend/);assert.doesNotMatch(reply,/<Dial/);
 reply=await sim.say("maybe");assert.match(reply,/not changed your request/);assert.doesNotMatch(reply,/<Dial/);assert.equal(sim.bookingCount,0);
});

test("accepted deep scope uses the web-approved planning duration, and adding dryer does not silently downgrade it",async()=>{
 const sim=simulation();
 await sim.say("five rooms carpet cleaning");
 await sim.say("How do I know if I need deep cleaning?");
 await sim.say("heavy traffic");
 await sim.say("yes, choose deep cleaning");
 assert.equal(sim.state?.promotionCode,"FIVEDEEP");
 const reply=await sim.say("also add dryer vent cleaning");
 assert.deepEqual(cartItems(sim.state!),["carpet","dryer"]);assert.equal(sim.state?.requestedFiveRoomOffer,"FIVEDEEP");assert.equal(sim.state?.quoteOnly,true);assert.equal(quoteForVoiceState(sim.state!),null);
 assert.match(reply,/Deep cleaning with shampoo requested/);
});
test("legitimate pet treatment mixed quote retains compound ZIP plus FAQ, out-of-order street, and state-only clarification",async()=>{
 const sim=simulation();
 await sim.say("five rooms carpet cleaning plus dryer vent cleaning");
 await sim.say("done");
 let reply=await sim.say("James Test");assert.match(reply,/pet enzyme/);
 reply=await sim.say("Yes");assert.match(reply,/Pet enzyme treatment depends on affected scope and home size/);assert.equal(sim.state?.quoteOnly,true);
 assert.deepEqual(cartItems(sim.state!),["carpet","dryer","pet_odor"]);
 reply=await sim.say("done");assert.match(reply,/five-digit ZIP/);
 reply=await sim.say("30297, how much is the uh, pet treatment?",".935");
 assert.equal(sim.state?.zip,"30297");assert.match(reply,/\$65/);assert.match(reply,/\$80/);assert.match(reply,/\$120/);assert.match(reply,/three, zero, two, nine, seven/);reply=await sim.say("yes");assert.match(reply,/What city is the service address in/);
 assert.doesNotMatch(reply,/What is the five-digit ZIP/);
 reply=await sim.say("123 Example Drive");assert.match(reply,/one, two, three/);reply=await sim.say("yes");assert.match(reply,/What city/);
 assert.equal(sim.state?.address,"123 Example Drive");assert.equal(sim.state?.streetAddressCaptured,true);assert.equal(sim.state?.city,undefined);
 reply=await sim.say("GA");assert.match(reply,/Georgia is the state/);assert.match(reply,/What city/);assert.doesNotMatch(reply,/<Dial/);
 assert.equal(sim.state?.city,undefined);assert.equal(sim.state?.address,"123 Example Drive");
 reply=await sim.say("Forest Park, GA");assert.equal(sim.state?.city,"Forest Park");assert.match(reply,/callback number/);
 reply=await sim.say("yes");assert.match(reply,/how did you hear/);
 reply=await sim.say("skip");assert.match(reply,/<Dial/);assert.match(reply,/itemized quote/);
 assert.equal(sim.finalState?.address,"123 Example Drive");assert.equal(sim.finalState?.city,"Forest Park");assert.equal(sim.finalState?.zip,"30297");assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
});
test("compound ZIP plus FAQ in an ordinary booking advances to street then city without duplicate reservation",async()=>{
 const sim=simulation();
 await sim.say("five rooms carpet cleaning");
 await sim.say("James Test");await sim.say("no");
 await sim.say("done");await sim.say("book service");await sim.say("tomorrow");
 await sim.say("10:15 AM");
 let reply=await sim.say("30297, how much is pet treatment?");
 assert.equal(sim.state?.zip,"30297");assert.match(reply,/\$65/);assert.match(reply,/three, zero, two, nine, seven/);reply=await sim.say("yes");assert.match(reply,/street address/);
 assert.equal(sim.state?.petTreatment,false);
 reply=await sim.say("123 Example Drive");assert.match(reply,/one, two, three/);reply=await sim.say("yes");assert.match(reply,/What city/);
 reply=await sim.say("Forest Park GA 30297");assert.match(reply,/callback number/);assert.equal(sim.state?.city,"Forest Park");
 await sim.say("yes");reply=await sim.say("skip");assert.match(reply,/\$184\.00/);assert.equal(sim.calendarCount,1);assert.equal(sim.bookingCount,0);
 reply=await sim.say("yes");assert.equal(sim.bookingCount,1);assert.match(reply,/Mock booking intercepted/);
});
test("repeated state-only reply is bounded; city and ZIP mismatch never overwrites known location",async()=>{
 const sim=simulation();
 await sim.say("five rooms carpet cleaning plus dryer vent cleaning");await sim.say("done");await sim.say("James Test");await sim.say("yes");await sim.say("done");await sim.say("30297");await sim.say("yes");
 let reply=await sim.say("Forest Park GA 30303");assert.equal(sim.state?.zip,"30297");assert.equal(sim.state?.city,undefined);assert.doesNotMatch(reply,/<Dial/);
 reply=await sim.say("Forest Park GA 30297");assert.equal(sim.state?.city,"Forest Park");assert.match(reply,/callback number/);
 const other=simulation();await other.say("five rooms carpet cleaning plus dryer vent cleaning");await other.say("done");await other.say("James Test");await other.say("yes");await other.say("done");await other.say("30297");await other.say("yes");
 reply=await other.say("GA");assert.doesNotMatch(reply,/<Dial/);assert.match(reply,/Georgia is the state/);reply=await other.say("Georgia");assert.match(reply,/<Dial/);assert.equal(other.bookingCount,0);
});

test("digit-by-digit ZIP and alphanumeric street corrections require separate confirmation before booking",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning");await sim.say("James Test");await sim.say("no");await sim.say("done");await sim.say("book service");await sim.say("tomorrow");await sim.say("10:15 AM");
 let reply=await sim.say("three zero two nine seven");
 assert.match(reply,/three, zero, two, nine, seven/);assert.equal(sim.state?.zip,"30297");assert.equal(sim.state?.zipConfirmed,false);
 reply=await sim.say("No, three zero two nine eight");assert.equal(sim.state?.zip,"30298");assert.equal(sim.state?.zipConfirmed,false);assert.match(reply,/three, zero, two, nine, eight/);
 reply=await sim.say("yes");assert.equal(sim.state?.zipConfirmed,true);assert.match(reply,/street address/);
 reply=await sim.say("one two three letter A Example Drive");assert.equal(sim.state?.address,"123A Example Drive");assert.equal(sim.state?.streetNumberConfirmed,false);assert.match(reply,/one, two, three, A/);
 reply=await sim.say("No, one two four letter A");assert.equal(sim.state?.address,"124A Example Drive");assert.equal(sim.state?.streetNumberConfirmed,false);assert.match(reply,/one, two, four, A/);
 reply=await sim.say("yes");assert.equal(sim.state?.streetNumberConfirmed,true);assert.match(reply,/What city/);
 await sim.say("Forest Park");await sim.say("yes");reply=await sim.say("skip");
 assert.match(reply,/one, two, four, A Example Drive/);assert.match(reply,/ZIP three, zero, two, nine, eight/);assert.equal(sim.bookingCount,0);
 reply=await sim.say("yes");assert.equal(sim.bookingCount,1);
});
test("rejecting ZIP without replacement asks for digits again; ambiguous confirmation does not invent a corrected number",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning");await sim.say("James Test");await sim.say("no");await sim.say("done");await sim.say("book service");await sim.say("tomorrow");await sim.say("10:15 AM");
 let reply=await sim.say("3 0 2 9 7");assert.equal(sim.state?.zip,"30297");assert.match(reply,/three, zero, two, nine, seven/);
 reply=await sim.say("no");assert.equal(sim.state?.zip,null);assert.match(reply,/five ZIP digits one at a time/);
 reply=await sim.say("three zero two nine eight");assert.equal(sim.state?.zip,"30298");assert.match(reply,/three, zero, two, nine, eight/);
 reply=await sim.say("maybe");assert.equal(sim.state?.zipConfirmed,false);assert.match(reply,/clear confirmation/);assert.equal(sim.bookingCount,0);
});
test("residential estimate request never reaches calendar or payment, captures scope and contact",async()=>{
 const sim=simulation();
 let reply=await sim.say("I just want an estimate for air duct cleaning");
 assert.match(reply,/Residential estimates are prepared remotely/);assert.match(reply,/scope/);
 reply=await sim.say("Two HVAC units and twenty vents");assert.match(reply,/first and last name/);
 reply=await sim.say("James Test");assert.match(reply,/ZIP code/);
 reply=await sim.say("30303");assert.match(reply,/three, zero, three, zero, three/);
 reply=await sim.say("yes");assert.match(reply,/city/);
 reply=await sim.say("Atlanta");assert.match(reply,/callback number/);
 reply=await sim.say("yes");assert.match(reply,/how did you hear/);
 reply=await sim.say("skip");assert.match(reply,/itemized remote estimate/);
 assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);assert.equal(sim.finalState?.estimateOnly,true);assert.match(sim.finalState?.estimateScope||"",/twenty vents/);
});
test("late estimate-only clarification prevents booking even after cart acceptance",async()=>{
 const sim=simulation();
 await sim.say("5 room carpet cleaning plus dryer vent cleaning");
 await sim.say("No, that's all.");
 const reply=await sim.say("I only need an estimate");
 assert.match(reply,/No crew or deposit/);assert.equal(sim.state?.estimateOnly,true);
 assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
});
test("generic estimate first asks for service and separate scope, not a calendar slot",async()=>{
 const sim=simulation();let reply=await sim.say("Can I get an estimate?");
 assert.match(reply,/remote estimate for/);reply=await sim.say("Dryer vent cleaning");assert.match(reply,/describe the scope/);
 reply=await sim.say("One dryer vent exits the side of the house");assert.match(reply,/first and last name/);
 assert.equal(sim.calendarCount,0);assert.equal(sim.bookingCount,0);
});
test("proactive price-and-intent gate does not interpret a date or plain yes as service acceptance",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning");await sim.say("James Test");await sim.say("no");
 let reply=await sim.say("done");assert.match(reply,/ready to book/);assert.match(reply,/\$184\.00/);
 reply=await sim.say("tomorrow");assert.match(reply,/ready to book/);assert.equal(sim.calendarCount,0);assert.equal(sim.bookingCount,0);
 reply=await sim.say("yes");assert.match(reply,/<Dial/);assert.match(reply,/No appointment or deposit/);assert.equal(sim.bookingCount,0);
});
test("proactive gate's estimate-only response retains collected service and never accesses calendar",async()=>{
 const sim=simulation();await sim.say("five rooms carpet cleaning");await sim.say("James Test");await sim.say("no");
 let reply=await sim.say("done");assert.match(reply,/ready to book/);
 reply=await sim.say("estimate only");assert.match(reply,/Residential estimates are prepared remotely/);assert.equal(sim.state?.service,"carpet");
 assert.equal(sim.state?.estimateOnly,true);assert.equal(sim.calendarCount,0);assert.equal(sim.bookingCount,0);
});
test("commercial quote bypasses residential gate and goes to the commercial office, not a cleaning booking",async()=>{
 const sim=simulation();const reply=await sim.say("I need a commercial property quote for an office building");
 assert.match(reply,/<Dial/);assert.match(reply,/James Alston/);assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
});

test("initial menu advertises voice-first vendor office routing",()=>{
 const prompt=nextVoiceQuestion(newVoiceCall(sid,caller))!;
 assert.match(prompt,/vendors, suppliers, or work orders/);
 assert.match(prompt,/say vendor or speak to the office/);
});
test("vendors and dispatch callers bypass service intake and reach office",async()=>{
 for(const words of ["vendor","I'm a vendor with a commercial work order for HVAC","supplier","dispatch calling about an air duct work order","speak to the office","office","please transfer me to the office"]){
  const sim=simulation();
  const reply=await sim.say(words);
  assert.ok(reply.includes("<Number>"+SHACOLE_NUMBER+"</Number>"),words);
  assert.match(reply,/action="\/api\/voice\/missed-call"/);
  assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);assert.equal(sim.modelCount,0);
  assert.equal(sim.state,null);
 }
 const sim=simulation();const reply=await sim.press("0");
 assert.ok(reply.includes("<Number>"+SHACOLE_NUMBER+"</Number>"));
 assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
});
test("vendor office request interrupts customer cart without scheduling or payment",async()=>{
 const sim=simulation();await sim.say("5 room carpet cleaning plus dryer vent cleaning");
 const reply=await sim.say("I have a work order and want to speak to the office");
 assert.ok(reply.includes("<Number>"+SHACOLE_NUMBER+"</Number>"));
 assert.equal(sim.bookingCount,0);assert.equal(sim.calendarCount,0);
});
test("ordinary residential service and commercial quote retain their separate paths",async()=>{
 const sim=simulation();const reply=await sim.say("dryer vent cleaning");
 assert.doesNotMatch(reply,/<Dial/);assert.match(reply,/175 dollars/);
 const commercial=simulation();assert.match(await commercial.say("commercial cleaning quote for an office building"),/James Alston/);
 const quiet=simulation();assert.doesNotMatch(await quiet.say("vendor","0.15"),/<Dial/);
});

test("street names do not trigger the vendor transfer matcher",async()=>{
 const {vendorOfficeRequest}=await import("../lib/twilio-voice.ts");
 for(const speech of ["123 Vendor Road","124 Dispatch Street","567 Office Park Drive","I want to clean my commercial office building"])assert.equal(vendorOfficeRequest(speech),false,speech);
});
