import assert from "node:assert/strict";
import crypto from "node:crypto";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import test from "node:test";

import {
  applyVoicePatch,
  appointmentTime,
  carpetPromotionFor,
  fallbackVoiceTurn,
  explicitVoiceService,
  quoteOnlyService,
  quoteOnlyServiceMessage,
  namedVoicePromotion,
  residentialMoveReference,
  officePromoMessage,
  voicePatchHasSignal,
  explicitServiceChange,
  voiceMenuDigit,
  normalizeVoiceSpeech,
  hvacQuoteRequest,
  nextVoiceQuestion,
  newVoiceCall,
  quoteForVoiceState,
  stateIsBookable
} from "../lib/voice-agent.ts";
import {PROMOTIONS} from "../lib/promotions.ts";
import {
  escapeXml,
  gatherPayment,
  transfer,
  gather,
  likelyCommercialRequest,
  likelyHumanRequest,
  publicWebhookUrl,
  say,
  validTwilioSignature
} from "../lib/twilio-voice.ts";

test("the room count selects the published 3-, 4-, and 5-area offers", () => {
  assert.equal(carpetPromotionFor(3)?.code, "CARPET119");
  assert.equal(carpetPromotionFor(4)?.code, "FIVESTEAM");
  assert.equal(carpetPromotionFor(5)?.code, "FIVESTEAM");
  assert.equal(carpetPromotionFor(12), null);
});

test("the guided booking interview continues when the AI service is unavailable", () => {
  const start = newVoiceCall("CA-fallback", "+14045550101");
  assert.deepEqual(fallbackVoiceTurn(start, "My name is James Alston", "2026-09-09"), {
    customerName: "James Alston"
  });

  const named = applyVoicePatch(start, { customerName: "James Alston" });
  assert.deepEqual(fallbackVoiceTurn(named, "I need carpet cleaning", "2026-09-09"), { service: "carpet" });

  const carpet = applyVoicePatch(named, { service: "carpet" });
  assert.deepEqual(fallbackVoiceTurn(carpet, "four rooms", "2026-09-09"), { carpetAreas: 4 });
  const rooms = applyVoicePatch(carpet, { carpetAreas: 4 });
  assert.deepEqual(fallbackVoiceTurn(rooms, "yes, add odor treatment", "2026-09-09"), {
    petTreatment: true
  });
});

test("the outage fallback recognizes booking dates and appointment windows", () => {
  let state = newVoiceCall("CA-date", "+14045550101");
  state = applyVoicePatch(state, {
    customerName: "James Alston",
    service: "duct",
    zip: "30314",
    address: "123 Main Street"
  });
  state = {...state,promotionCode:"DUCT349",fixedScopeConfirmed:true};
  assert.deepEqual(fallbackVoiceTurn(state, "tomorrow", "2026-09-09"), { requestedDate: "2026-09-10" });
  state = applyVoicePatch(state, { requestedDate: "2026-09-10" });
  assert.deepEqual(fallbackVoiceTurn(state, "late afternoon please", "2026-09-09"), {
    requestedWindow: "late_afternoon"
  });
});

test("pet treatment, ENVMT, and the 20 percent deposit are calculated together", () => {
  const state = applyVoicePatch(newVoiceCall("CA123", "+14045550101"), {
    customerName: "Atlanta Customer",
    service: "carpet",
    carpetAreas: 3,
    petTreatment: true,
    zip: "30303",
    address: "1 Peachtree Street",
    requestedDate: "2026-10-12",
    requestedWindow: "morning"
  });
  const quote = quoteForVoiceState(state);
  assert.equal(quote?.promotion.code, "CARPET119");
  assert.equal(quote?.totalCents, 20_900);
  assert.equal(quote?.depositCents, 4_180);
  assert.equal(stateIsBookable(state), false);
  assert.equal(stateIsBookable({...applyVoicePatch(state, { confirmed: true }),zipConfirmed:true,streetNumberConfirmed:true,bookingIntentConfirmed:true}), true);
});

test("Atlanta appointment windows convert correctly across daylight saving time", () => {
  assert.equal(
    appointmentTime({ requestedDate: "2026-07-15", requestedWindow: "morning" })?.toISOString(),
    "2026-07-15T13:00:00.000Z"
  );
  assert.equal(
    appointmentTime({ requestedDate: "2026-01-15", requestedWindow: "morning" })?.toISOString(),
    "2026-01-15T14:00:00.000Z"
  );
});

test("Twilio signature verification uses the public URL and sorted form fields", () => {
  const url = "https://www.dcacleaningsolutions.com/api/voice/turn";
  const params = new URLSearchParams({ SpeechResult: "yes", CallSid: "CA123" });
  const token = "test_auth_token";
  const payload = `${url}CallSidCA123SpeechResultyes`;
  const signature = crypto.createHmac("sha1", token).update(payload).digest("base64");
  assert.equal(validTwilioSignature(url, params, signature, token), true);
  assert.equal(validTwilioSignature(url, params, "wrong", token), false);
});

test("Twilio signature verification uses exact case-sensitive parameter ordering", () => {
  const url = "https://www.dcacleaningsolutions.com/api/voice/incoming";
  const params = new URLSearchParams({
    Called: "+14706228962",
    CallToken: "%7B%22parentCallInfoToken%22%3A%22test%22%7D",
    CallStatus: "ringing",
    CallSid: "CA33fe6ac5d2f6c4bf44332e55b93975e4",
    AccountSid: "AC11111111111111111111111111111111"
  });
  const token = "test_auth_token";
  const payload =
    `${url}AccountSidAC11111111111111111111111111111111` +
    `CallSidCA33fe6ac5d2f6c4bf44332e55b93975e4` +
    `CallStatusringing` +
    `CallToken%7B%22parentCallInfoToken%22%3A%22test%22%7D` +
    `Called+14706228962`;
  const signature = crypto.createHmac("sha1", token).update(payload).digest("base64");
  assert.equal(validTwilioSignature(url, params, signature, token), true);
});

test("voice XML is escaped and human requests are detected without AI", () => {
  assert.equal(escapeXml(`A&B <test> "quote"`), "A&amp;B &lt;test&gt; &quot;quote&quot;");
  assert.equal(
    say("Welcome & hello!"),
    '<Say voice="Polly.Ayanda-Neural" language="en-ZA">Welcome &amp; hello!</Say>'
  );
  assert.equal(likelyHumanRequest("Please transfer me to Shacole"), true);
  assert.equal(likelyHumanRequest("I need three rooms cleaned"), false);
  assert.match(gatherPayment("Pay now"), /timeout="60"/);
  assert.match(gatherPayment("Pay now"), /numDigits="1"/);
});

test("new phone bookings start without a pending deposit", () => {
  const state = newVoiceCall("CA-new", "+14045550101");
  assert.equal(state.pendingJobId, null);
  assert.equal(state.pendingDepositCents, null);
  assert.equal(state.depositChecks, 0);
});

test("commercial calls and quotes route to James while residential calls stay with the scheduler", () => {
  assert.equal(likelyCommercialRequest("I need a commercial carpet cleaning quote"), true);
  assert.equal(likelyCommercialRequest("We manage an apartment complex"), true);
  assert.equal(likelyCommercialRequest("Our church needs the carpets cleaned"), true);
  assert.equal(likelyCommercialRequest("I need three rooms cleaned at my house"), false);
});

test("the configured public webhook path wins over a rewritten Netlify URL", () => {
  const previous = process.env.VOICE_PUBLIC_BASE_URL;
  process.env.VOICE_PUBLIC_BASE_URL = "https://www.dcacleaningsolutions.com";
  try {
    const req = new Request("https://dcacleaningfirm.netlify.app/.netlify/functions/voice-incoming");
    assert.equal(
      publicWebhookUrl(req, "/api/voice/incoming"),
      "https://www.dcacleaningsolutions.com/api/voice/incoming"
    );
  } finally {
    if (previous === undefined) delete process.env.VOICE_PUBLIC_BASE_URL;
    else process.env.VOICE_PUBLIC_BASE_URL = previous;
  }
});

test("explicit five-room dryer bundle survives later room counts and keeps its published deposit", () => {
  let state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet" }, new Date(), "five rooms plus dryer vent");
  state = applyVoicePatch(state, { carpetAreas: 5, promotionCode: "FIVESTEAM" });
  assert.equal(state.promotionCode, "FIVEDRY229");
  assert.equal(quoteForVoiceState(state)?.totalCents, 22900);
  assert.equal(quoteForVoiceState(state)?.depositCents, 4580);
  state = applyVoicePatch(state, { confirmed: true }, new Date(), "Actually, steam only");
  assert.equal(state.confirmed, false);
  assert.equal(state.promotionCode, "FIVESTEAM");
  assert.equal(quoteForVoiceState(state)?.depositCents, 3680);
});

test("an unsupported room count does not silently substitute a different offer", () => {
  let state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet" }, new Date(), "five rooms with dryer vent");
  state = applyVoicePatch(state, { carpetAreas: 6 });
  assert.equal(quoteForVoiceState(state), null);
});

test("ordinary three-room steam-only scope does not select the five-room promotion", () => {
  const state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet", carpetAreas: 3 }, new Date(), "Three rooms, steam only, no dryer vent");
  assert.equal(state.promotionCode, "CARPET119");
  assert.equal(quoteForVoiceState(state)?.totalCents, 14400);
});

test("a dryer-vent request without five-room offer evidence cannot get a steam-only quote", () => {
  let state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet" }, new Date(), "Carpet cleaning and dryer vent");
  state = applyVoicePatch(state, { carpetAreas: 3 });
  assert.equal(quoteForVoiceState(state), null);
});

test("skip the dryer vent switches a selected five-room bundle to steam and requires reconfirmation", () => {
  const state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet", carpetAreas: 5 }, new Date(), "five rooms plus dryer vent");
  assert.equal(state.promotionCode, "FIVEDRY229");
  const corrected = applyVoicePatch(state, { confirmed: true }, new Date(), "skip the dryer vent");
  assert.equal(corrected.promotionCode, "FIVESTEAM");
  assert.equal(corrected.confirmed, false);
  assert.equal(quoteForVoiceState(corrected)?.totalCents, 18400);
});

test("removing an explicitly coded dryer bundle returns smaller jobs to their normal offer", () => {
  const state = applyVoicePatch(newVoiceCall("test", ""), { service: "carpet", carpetAreas: 3 }, new Date(), "FIVEDRY229");
  const corrected = applyVoicePatch(state, { confirmed: true }, new Date(), "not the dryer vent");
  assert.equal(corrected.promotionCode, "CARPET119");
  assert.equal(corrected.confirmed, false);
});

test("standalone dryer and duct offers use exact catalog, and confirmed safe scope before booking", () => {
  for (const [words, code, total, dep] of [
    ["dryer vent cleaning", "DRYER175", 20000, 4000],
    ["air ducts with sanitizer", "DUCT349", 34900, 6980],
    ["air ducts with dryer vent and sanitizer", "DUCTDRY525", 52500, 10500]
  ] as const) {
    let s=applyVoicePatch(newVoiceCall("CA-local","+14045550101"),{customerName:"Local Tester"});
    s=applyVoicePatch(s,fallbackVoiceTurn(s,words,"2026-12-29"),new Date(),words);
    assert.equal(quoteForVoiceState(s)?.promotion.code,code);
    assert.equal(quoteForVoiceState(s)?.totalCents,total);
    assert.equal(quoteForVoiceState(s)?.depositCents,dep);
    if(code==="DRYER175")s=applyVoicePatch(s,{},new Date(),"standalone");
    s=applyVoicePatch(s,{zip:"30303",address:"1 Test Street",requestedDate:"2027-01-05",requestedWindow:"morning",confirmed:true});
    assert.equal(stateIsBookable(s),false);
    s=applyVoicePatch(s,{},new Date(),"yes");
    assert.equal(s.fixedScopeConfirmed,true);
    assert.equal(stateIsBookable(s),false);
    s={...applyVoicePatch(s,{confirmed:true}),zipConfirmed:true,streetNumberConfirmed:true,bookingIntentConfirmed:true};
    assert.equal(stateIsBookable(s),true);
  }
});
test("ambiguous and complex requests do not receive automatic quotes",()=>{
  for(const words of ["HVAC repair","mold treatment in air ducts","two HVAC systems","roof dryer vent","move out cleaning 4 bedrooms"]){
    const s=applyVoicePatch(newVoiceCall("CA-local",""),{service:words.includes("move")?"move":"duct"},new Date(),words);
    assert.equal(quoteForVoiceState(s),null,words);
  }
  const ambiguous=applyVoicePatch(newVoiceCall("CA-local",""),{service:"duct",promotionCode:"DUCT349"},new Date(),"air duct cleaning");
  assert.equal(quoteForVoiceState(ambiguous),null);
});

test("service-first voice intake understands dryer phrase variants, not as caller names",()=>{
  const start=newVoiceCall("CA-local","+14045550101");
  assert.match(nextVoiceQuestion(start)||"",/dryer vent cleaning/);
  for(const phrase of ["dryer vent cleaning","drier vent cleaning","dry er vent","driver vent cleaning","dryervents","dryer vents","dryer lint cleaning"]){
    assert.equal(explicitVoiceService(phrase),"dryer");
    const patch=fallbackVoiceTurn(start,phrase,"2026-12-29");
    assert.equal(patch.service,"dryer"); assert.equal(patch.customerName,undefined);
    const state=applyVoicePatch(start,patch,new Date(),normalizeVoiceSpeech(phrase));
    assert.equal(quoteForVoiceState(state)?.totalCents,20000);
    assert.equal(quoteForVoiceState(state)?.depositCents,4000);
    assert.match(nextVoiceQuestion(state)||"",/only service/);
    assert.match(nextVoiceQuestion(applyVoicePatch(state,{},new Date(),"standalone"))||"",/first and last name/);
    assert.equal(fallbackVoiceTurn(state,phrase,"2026-12-29").customerName,undefined);
  }
  assert.equal(explicitVoiceService("no dryer vent cleaning"),null);
});
test("HVAC speech is quote-only, never misclassified as duct cleaning",()=>{
  for(const phrase of ["HVAC tune-up","H V A C maintenance","AC maintenance","air conditioning tune up","refrigerant recharge","maintenance","HVAC repair"]){
    assert.equal(hvacQuoteRequest(phrase),true);
    const state=applyVoicePatch(newVoiceCall("CA-local",""),{service:"hvac"},new Date(),phrase);
    assert.equal(quoteForVoiceState(state),null);assert.equal(stateIsBookable(state),false);
  }
  assert.equal(hvacQuoteRequest("air duct cleaning"),false);
});
test("service speech hints permit multiword utterance and leave payment Gather unchanged",()=>{
  const xml=gather("Which service do you need?");
  assert.match(xml,/hints="[^"]*dryer vent cleaning/);
  assert.match(xml,/speechTimeout="3"/);
  assert.match(gather("May I have your name?"),/hints="[^"]*dryer vent cleaning/);
  assert.match(gather("I did not hear that. Please say it again."),/hints="[^"]*dryer vent cleaning/);
  assert.doesNotMatch(gatherPayment("Pay now"),/hints=/);
});

test("keypad fallback and explicit service correction clear the earlier quote",()=>{
  assert.equal(voiceMenuDigit("3"),"dryer");
  assert.equal(voiceMenuDigit("6"),"hvac");
  assert.equal(voiceMenuDigit("0"),"office");
  assert.equal(voiceMenuDigit("9"),null);
  let state=applyVoicePatch(newVoiceCall("CA-local",""),{customerName:"Test",service:"carpet",carpetAreas:5,petTreatment:true});
  assert.equal(explicitServiceChange(state,"Actually, dryer vent cleaning"),"dryer");
  assert.equal(explicitServiceChange(state,"with dryer vent cleaning"),null);
  state=applyVoicePatch(state,{service:"dryer"},new Date(),"Actually, dryer vent cleaning");
  assert.equal(state.carpetAreas,null);assert.equal(state.petTreatment,null);assert.equal(state.confirmed,false);
  assert.equal(quoteForVoiceState(state)?.totalCents,20000);
});

test("published service lanes are recognized and acknowledged without invented prices",()=>{
  const entries=[["area rug cleaning","rug"],["mattress cleaning","mattress"],["tile and grout cleaning","tile"],["hardwood floor cleaning","hard_floor"],["designer furniture cleaning","luxury_furniture"],["upholstery cleaning","upholstery"],["pet odor treatment","pet_odor"],["mold remediation","mold"],["flood cleanup","water_extraction"],["carpet restoration","restoration"],["move out cleaning","move"],["carpet and air duct cleaning","combo"],["antimicrobial treatment","treatment"],["HVAC tune up","hvac"]] as const;
  for(const [phrase,service] of entries){
    assert.equal(explicitVoiceService(phrase),service,phrase);
    assert.equal(quoteOnlyService(service),true);
    const state=applyVoicePatch(newVoiceCall("CA-local",""),{service},new Date(),phrase);
    assert.equal(quoteForVoiceState(state),null,phrase);
    assert.equal(stateIsBookable(state),false);
    assert.match(quoteOnlyServiceMessage(service),/office will review/);
    assert.doesNotMatch(quoteOnlyServiceMessage(service),/\$/);
  }
});
test("all published offer codes have exact scope and reference totals, never a new charge",()=>{
  for(const p of PROMOTIONS){
    assert.equal(namedVoicePromotion(p.code)?.code,p.code,p.code);
    const spoken=officePromoMessage(p);
    assert.ok(spoken.includes(p.summary),p.code);
    assert.ok(spoken.includes("$"+(p.price+25).toFixed(2)),p.code);
    assert.match(spoken,/office will verify/);
  }
  assert.equal(namedVoicePromotion("FIVEPET or FIVEDEEP"),null);
  assert.equal(namedVoicePromotion("DUCT349 two HVAC systems"),null);
  assert.equal(namedVoicePromotion("five rooms deep cleaning with pet treatment")?.code,"FIVEPET");
  assert.equal(namedVoicePromotion("essential clean")?.code,"MOVE249");
});
test("voice-first prompt never speaks dial instructions; empty extraction is detectable",()=>{
  const question=nextVoiceQuestion(newVoiceCall("CA-local",""))||"";
  assert.match(question,/tell me what you need/);
  assert.doesNotMatch(question,/press|dial/i);
  assert.equal(voicePatchHasSignal({customerName:null,service:null,confirmed:false,wantsHuman:false}),false);
  assert.equal(voicePatchHasSignal({petTreatment:false}),true);
});

test("voice promotion figures match the public pricing source exactly",()=>{
  const context={window:{}} as any;
  runInNewContext(readFileSync(new URL("../data/pricing.js",import.meta.url),"utf8"),context);
  const pricing=context.window.DCA_PRICING;
  assert.equal(pricing.environmentalFee,25);
  assert.equal(pricing.treatments.dryerVent.price,175);
  assert.equal(pricing.treatments.dryerVentAddOn.price,60);
  assert.equal(pricing.specials.length,PROMOTIONS.length);
  for(const p of PROMOTIONS)assert.equal(pricing.specials.find((x:any)=>x.code===p.code)?.price,p.price,p.code);
});
test("second unclear or silent answer routes to office, with voice-first payment recovery",()=>{
  const route=readFileSync(new URL("../lib/voice-turn-core.ts",import.meta.url),"utf8");
  assert.match(route,/state.emptyTurns>=2.*finishCall/);
  assert.match(route,/state.emptyTurns >= 2/);
  assert.match(route,/say payment complete/i);
  assert.doesNotMatch(route,/press 1|press 2/i);
});

test("legacy residential move packages remain distinct from small vacant unit offers",()=>{
  assert.equal(namedVoicePromotion("move out deep clean"),null);
  assert.equal(namedVoicePromotion("vacant apartment deep clean")?.code,"MOVE399");
  assert.match(residentialMoveReference("basic move out refresh")||"",/224.99/);
  assert.match(residentialMoveReference("residential move out deep clean")||"",/574.99/);
  assert.match(residentialMoveReference("complete home move out cleaning")||"",/924.99/);
  assert.equal(residentialMoveReference("vacant move out deep clean"),null);
});

test("all receptionist generated prompts use supported Ayanda Neural locale while ASR stays US English",()=>{
  const speech=[say("Hello & welcome"),gather("Which service do you need?"),gatherPayment("Say payment complete"),transfer("+14045550101","The office can help.")];
  for(const xml of speech){
    assert.match(xml,/<Say voice="Polly.Ayanda-Neural" language="en-ZA">/);
    assert.doesNotMatch(xml,/Joanna|Generative/);
    if(xml.includes("<Gather")) assert.match(xml,/<Gather[^>]*language="en-US"/);
  }
  assert.match(say("<&>"),/&lt;&amp;&gt;/);
});
