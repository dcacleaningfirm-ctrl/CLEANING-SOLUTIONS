import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { nextStep, trackedPath } from "../assets/booking-specialist.mjs";

const scope = {window: {DCA_PRICING: undefined}};
vm.runInNewContext(readFileSync("data/pricing.js","utf8"), scope);
const catalog = scope.window.DCA_PRICING;

function expectOffer(answers, code, amount, deposit) {
  const result = nextStep(answers,catalog);
  assert.equal(result.kind,"offer");
  assert.match(result.path,new RegExp(code));
  assert.equal(result.total,amount);
  assert.equal(result.deposit,deposit);
}
test("guided carpet package, combo and treatment transitions", ()=>{
  assert.equal(nextStep({},catalog),"service");
  assert.equal(nextStep({service:"carpet"},catalog),"carpet");
  const a={service:"carpet",carpet:"five",carpetCondition:"normal"};
  assert.equal(nextStep(a,catalog),"carpetDryer");
  expectOffer({...a,carpetDryer:"no"},"FIVESTEAM",184,36.8);
  expectOffer({...a,carpetDryer:"yes"},"FIVEDRY229",229,45.8);
  assert.equal(nextStep({...a,carpetCondition:"pet",carpetDryer:"yes"},catalog).kind,"quote");
  assert.equal(nextStep({...a,carpetCondition:"severe"},catalog).kind,"quote");
});
test("one-system duct package prices and unknown scope",()=>{
  expectOffer({service:"duct",ductScope:"one",ductCondition:"sanitizer"},"DUCT349",349,69.8);
  expectOffer({service:"duct",ductScope:"one",ductCondition:"dryer"},"DUCTDRY525",525,105);
  assert.equal(nextStep({service:"duct",ductScope:"multiple"},catalog).kind,"quote");
  assert.equal(nextStep({service:"duct",ductScope:"one",ductCondition:"unknown"},catalog).kind,"quote");
});
test("stand-alone dryer vent and small vacant-unit scope",()=>{
  const standalone = nextStep({service:"dryer",dryerScope:"yes"},catalog);
  assert.equal(standalone.path,"/book?service=dryer-vent");
  assert.equal(standalone.total,200);assert.equal(standalone.deposit,40);
  assert.equal(nextStep({service:"dryer",dryerScope:"no"},catalog).kind,"quote");
  expectOffer({service:"move",moveScope:"yes",moveTier:"essential"},"MOVE249",349,69.8);
  expectOffer({service:"move",moveScope:"yes",moveTier:"deep"},"MOVE399",549,109.8);
  expectOffer({service:"move",moveScope:"yes",moveTier:"complete"},"MOVE599",799,159.8);
  assert.equal(nextStep({service:"move",moveScope:"no"},catalog).kind,"quote");
});
test("missing catalog offers never invent prices",()=>{
  assert.equal(nextStep({service:"duct",ductScope:"one",ductCondition:"sanitizer"},{specials:[]}).kind,"quote");
});
test("attribution survives package links, ignores unrelated data & stale source",()=>{
  assert.equal(trackedPath("/quote?code=FIVESTEAM","?utm_source=ceohero&utm_medium=referral&utm_campaign=leadlove&email=ignore"),"/quote?code=FIVESTEAM&utm_source=ceohero&utm_medium=referral&utm_campaign=leadlove");
  assert.equal(trackedPath("/quote?code=DUCT349","",{utm_source:"google",utm_medium:"organic"}),"/quote?code=DUCT349&utm_source=google&utm_medium=organic");
  assert.equal(trackedPath("/book?service=dryer-vent","?gclid=abc",{utm_source:"old"}),"/book?service=dryer-vent&gclid=abc");
  assert.equal(trackedPath("/move-cleaning-specials?code=MOVE249#request","?utm_source=square"),"/move-cleaning-specials?code=MOVE249&utm_source=square#request");
  assert.equal(trackedPath("https://evil.example/", "?gclid=abc"),"/contact");
});
test("public entry points include the widget and shared catalog, not the checkout",()=>{
  for (const file of ["index.html","services.html","promotions.html","carpet-cleaning.html","air-duct-cleaning.html","dryer-vent-cleaning.html","upholstery-cleaning.html","move-in-move-out-cleaning.html","move-cleaning-specials.html"]){
    const contents=readFileSync(file,"utf8");
    assert.match(contents,/\/assets\/booking-specialist\.mjs/);
    assert.match(contents,/\/assets\/booking-specialist\.css/);
    assert.match(contents,/\/data\/pricing\.js/);
  }
  assert.doesNotMatch(readFileSync("quote.html","utf8"),/booking-specialist/);
});
