import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newVoiceCall,applyVoicePatch,quoteForVoiceState,confirmationQuestion,needsStainNotice,STAIN_NOTICE} from "../lib/voice-agent.ts";
import {cartItems,editVoiceCart,setVoiceCart,cartReviewQuestion,cartDone,contactReviewQuestion,applyContactReview,callbackLastFour} from "../lib/voice-cart.ts";
const activitySource=readFileSync(new URL("../lib/voice-call-activity.ts",import.meta.url),"utf8");
function seeded(){return applyVoicePatch(newVoiceCall("CA"+"a".repeat(32),"+14045550101"),{service:"carpet",customerName:"Test Caller",carpetAreas:5,petTreatment:false});}
function change(state:any, text:string){const edit=editVoiceCart(state,text);assert.ok(edit,text);return setVoiceCart(state,edit!,text);}
test("adding and removing an existing service never stacks offers or fees; one approved package",()=>{
 let s=change(seeded(),"also add dryer vent cleaning");
 assert.deepEqual(cartItems(s),["carpet","dryer"]);assert.equal(s.promotionCode,"FIVEDRY229");assert.equal(s.confirmed,false);
 assert.equal(quoteForVoiceState(s),null);
 s=change(s,"also add dryer vent cleaning");assert.equal(cartItems(s).length,2);
 s={...s,cartReviewPending:false,cartReviewed:true};
 const q=quoteForVoiceState(s)!;assert.equal(q.totalCents,22900);assert.equal(q.depositCents,4580);assert.equal(q.items.filter(i=>i.kind==="fee").length,1);
 s=change(s,"remove dryer vent");assert.deepEqual(cartItems(s),["carpet"]);assert.equal(s.promotionCode,"FIVESTEAM");
 s={...s,cartReviewPending:false,cartReviewed:true};assert.equal(quoteForVoiceState(s)?.totalCents,18400);
});
test("duct plus dryer uses existing one-system package; multiple or unsupported scope office-only",()=>{
 let s=change(newVoiceCall("CA"+"a".repeat(32),""),"air duct cleaning and dryer vent cleaning");
 assert.deepEqual(cartItems(s),["duct","dryer"]);assert.equal(s.promotionCode,"DUCTDRY525");
 s={...s,cartReviewPending:false};assert.equal(quoteForVoiceState(s)?.totalCents,52500);assert.equal(quoteForVoiceState(s)?.depositCents,10500);
 s=change(s,"also add mattress cleaning");assert.deepEqual(cartItems(s),["duct","dryer","mattress"]);assert.equal(s.quoteOnly,true);assert.equal(quoteForVoiceState({...s,cartReviewPending:false}),null);
 assert.match(cartReviewQuestion(s),/air duct cleaning, dryer vent cleaning, mattress cleaning/);
 assert.match(activitySource,/cartServices.*join/);
});
test("mixed and ambiguous changes preserve full service list and block speculative charge",()=>{
 const s=change(seeded(),"also add air duct cleaning and area rug cleaning");
 assert.deepEqual(cartItems(s),["carpet","duct","rug"]);assert.equal(s.quoteOnly,true);
 assert.equal(quoteForVoiceState({...s,cartReviewPending:false}),null);
 const ambiguous=change(s,"remove rug and add mattress");
 assert.equal(ambiguous.cartUncertain,true);assert.equal(quoteForVoiceState({...ambiguous,cartReviewPending:false}),null);
 assert.equal(cartDone("no thanks"),true);
 assert.equal(editVoiceCart(seeded(),"no pet treatment"),null);
});
test("contact review captures city/callback/source without inferring attribution; alternate number blocks payment",()=>{
 let s={...seeded(),zip:"30303",zipConfirmed:true};
 assert.match(contactReviewQuestion(s)||"",/city/);
 s=applyContactReview(s,"Atlanta")!;assert.equal(s.city,"Atlanta");assert.match(contactReviewQuestion(s)||"",/0 1 0 1/);
 s=applyContactReview(s,"yes")!;assert.equal(s.callbackConfirmed,true);
 s=applyContactReview(s,"Google Maps")!;assert.equal(s.reportedSource,"Google Maps");assert.equal(contactReviewQuestion(s),null);
 assert.match(activitySource,/details.reportedSource=state.reportedSource/);assert.equal(callbackLastFour("anonymous"),null);
 let alt=applyContactReview({...seeded(),zip:"30303",zipConfirmed:true,city:"Atlanta"},"no")!;
 alt=applyContactReview(alt,"4045550102")!;assert.equal(alt.callbackPhone,"+14045550102");assert.equal(alt.quoteOnly,true);assert.equal(quoteForVoiceState(alt),null);
 const skip=applyContactReview({...s,sourceAsked:false,reportedSource:undefined},"skip")!;assert.equal(skip.reportedSource,undefined);
});
test("final spoken readback itemizes scope, deposit, location, slot, permanent stain disclosure",()=>{
 const state={...seeded(),cartServices:["carpet"] as const,city:"Atlanta",zip:"30303",address:"1 Fictional Street",requestedDate:"2027-01-05",requestedWindow:"morning" as const};
 const q=confirmationQuestion(state as any);for(const phrase of ["Carpet areas requested: 5","$159.00","$25.00","$184.00","$36.80","Atlanta","2027-01-05","morning",STAIN_NOTICE])assert.ok(q.includes(phrase),phrase);
 assert.equal(STAIN_NOTICE,"All stains and dye to fabrics are not guaranteed to be removed from all materials.");
 assert.match(cartReviewQuestion({...seeded(),cartServices:["rug","mattress"]}),/All stains and dye to fabrics are not guaranteed to be removed from all materials\./);
 assert.equal(needsStainNotice(["rug","mattress"]),true);assert.equal(needsStainNotice(["duct","dryer"]),false);
 const route=readFileSync(new URL("../lib/voice-turn-core.ts",import.meta.url),"utf8");assert.match(route,/state.cartReviewed.*state.city.*state.callbackConfirmed.*state.sourceAsked/);
 assert.match(route,/!wasFinalConfirmation/);
});
