import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { registerHooks } from "node:module";
registerHooks({ resolve(s,c,next) { if(c.parentURL?.includes('/lib/') && s.startsWith('.') && s.endsWith('.js')) return next(s.slice(0,-3)+'.ts',c); return next(s,c); } });
const { calculateCheckout } = await import('../lib/checkout-pricing.ts');
const { validateOfficeCoupon } = await import('../lib/office-coupons.ts');
const context:any = { window: {}, document: { querySelector:()=>null, querySelectorAll:()=>[] }, Intl };
vm.runInNewContext(fs.readFileSync('data/pricing.js','utf8'),context);
vm.runInNewContext(fs.readFileSync('assets/site.js','utf8'),context);

test('public calculator, office coupon and server agree; fee is charged once',()=>{
  for(const [code,total,deposit] of [['DUCT349',34900,6980],['DUCTDRY525',52500,10500]] as const) {
    const offer=context.window.DCA_BOOKING.special(code);
    for(const systems of [1,2,3]) {
      const expected=total+(systems-1)*19900;
      const server=calculateCheckout({orderMode:'special',promotionCode:code,quantities:{hvac_units:systems},treatments:['sanitizer','dryerVent']});
      assert.equal(server.totalCents,expected);
      assert.equal(server.depositCents,Math.ceil(expected*.2));
      assert.equal(Math.round((context.window.DCA_BOOKING.specialEstimate(offer,systems).total+25)*100),expected);
    }
    assert.equal(calculateCheckout({orderMode:'special',promotionCode:code}).depositCents,deposit);
    const line={label:code+' · '+offer.name,kind:'service',quantity:1,unitPriceCents:offer.price*100};
    const when=new Date('2026-12-28T15:00:00Z');
    assert.equal(validateOfficeCoupon(code,[line],{},when),null);
    assert.ok(validateOfficeCoupon(code,[line,{kind:'addon',label:'Sanitizer application',quantity:1,unitPriceCents:4500}],{},when));
    assert.ok(validateOfficeCoupon(code,[line,{...line,label:'CARPET199 · carpet'}],{},when));
    if(code==='DUCTDRY525') {
      assert.ok(validateOfficeCoupon(code,[line,{kind:'addon',label:'Dryer vent cleaning',quantity:1,unitPriceCents:6000}],{},when));
      assert.match(calculateCheckout({orderMode:'special',promotionCode:code}).serviceDetail,/one standard accessible dryer vent included per order/);
    }
  }
});

test('existing links retain their previous prices and sanitizer exclusion is explicit',()=>{
  for(const [code,total] of [['DUCT299',32400],['CARPET199',22400],['FIVESTEAM',18400],['FIVEDRY229',22900]] as const)
    assert.equal(calculateCheckout({orderMode:'special',promotionCode:code}).totalCents,total);
  assert.match(fs.readFileSync('promotions.html','utf8'),/Sanitizer is not included in DUCT299/);
});
