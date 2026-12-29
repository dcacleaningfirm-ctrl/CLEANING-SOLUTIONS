import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newVoiceCall,quoteForVoiceState} from "../lib/voice-agent.ts";
import {carpetAdviceQuestion,carpetCondition,carpetAdvicePrice,selectCarpetAdvice,acceptCarpetAdvice} from "../lib/voice-carpet-advice.ts";
test("carpet recommendation recognizes natural comparison, routine/soil/pet distinctions and explicit selection only",()=>{
 for(const phrase of ["How do you know if you need deep cleaning instead steam cleaning?", "What's the difference between steam and deep cleaning?", "Should I get deep cleaning rather than steam?", "when should i deep clean", "how much does deep cleaning cost?"])assert.equal(carpetAdviceQuestion(phrase),true,phrase);
 assert.equal(carpetAdviceQuestion("Move out deep cleaning"),false);
 assert.equal(carpetCondition("routine, light soil and no pet urine"),"steam");
 assert.equal(carpetCondition("greasy buildup and embedded dirt"),"deep");
 assert.equal(carpetCondition("heavy traffic and pet urine"),"deep_pet");
 assert.equal(carpetCondition("light soil but pet odor"),"pet_review");
 assert.equal(carpetCondition("severe contamination"),"assessment");
 assert.equal(acceptCarpetAdvice("yes, add deep cleaning","deep"),true);
 assert.equal(acceptCarpetAdvice("No, not deep","deep"),false);
 assert.equal(acceptCarpetAdvice("yes, add steam cleaning","deep"),false);
});
test("published packages are itemized at the approved cents; no amount assumed for more than five or unknown master scope",()=>{
 const s={...newVoiceCall("CA-local",""),service:"carpet" as const,carpetAreas:5,cartServices:["carpet"] as const,petTreatment:false};
 for(const [choice,total,deposit] of [["deep",25900,5180],["deep_pet",31900,6380]] as const){
  const chosen=selectCarpetAdvice(s as any,choice);
  const q=quoteForVoiceState({...chosen,cartReviewPending:false});
  assert.equal(q?.totalCents,total);assert.equal(q?.depositCents,deposit);
  assert.equal(q?.items.filter(i=>i.kind==="fee").length,1);assert.equal(q?.items.filter(i=>i.kind==="addon").length,0);
  const tooLarge=selectCarpetAdvice({...s,carpetAreas:6} as any,choice);
  assert.equal(tooLarge.quoteOnly,true);assert.equal(quoteForVoiceState(tooLarge),null);
  assert.match(carpetAdvicePrice({...s,masterSizePending:true} as any,choice),/will not be quoted/);
 }
 const web=readFileSync(new URL("../netlify/functions/web-booking-deposit.mts",import.meta.url),"utf8");
 const voice=readFileSync(new URL("../lib/voice-booking.ts",import.meta.url),"utf8");
 assert.match(web,/durationMinutes: pricing\.promotionCode\?\.startsWith\("CARPET"\) \? 120 : 180/);
 assert.match(voice,/\["FIVEDRY229","FIVEDEEP","FIVEPET"\].*return 180/);
 assert.match(carpetAdvicePrice({...s,carpetAreas:3,promotionCode:"CARPET119"} as any,"steam"),/\$144\.00/);
});
