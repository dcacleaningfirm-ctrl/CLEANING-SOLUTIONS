import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { turnoverScopeError } from "../lib/move-turnover-scope.ts";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("move-cleaning-specials.html");
const site = read("assets/site.js");
const catalog = read("data/pricing.js");
const depositScript = read("assets/general-deposit.js");
const api = read("netlify/functions/web-booking-deposit.mts");

const scope = {
  bedrooms: "1", bathrooms: "1", squareFootage: "1000", carpetedAreas: "3",
  condition: "Moderate", propertyReady: "Yes", extras: "No", moveType: "Move-Out",
};

test("new small vacant unit scope permits all three published offers and rejects beyond the allowance", () => {
  for (const code of ["MOVE249", "MOVE399", "MOVE599"]) {
    assert.equal(turnoverScopeError(code, scope), null);
    for (const field of ["bedrooms", "bathrooms", "squareFootage"]) {
      assert.match(turnoverScopeError(code, {...scope,[field]:field === "squareFootage" ? 1001 : 2}) || "", /tailored quote/);
    }
    for (const changes of [{ extras:"Yes" },{ condition:"Heavy" },{ propertyReady:"No" },{ moveType:"" },{ bathrooms: null },{ bedrooms: [] }]) {
      assert.match(turnoverScopeError(code, {...scope, ...changes}) || "", /tailored quote/);
    }
    assert.match(turnoverScopeError(code, undefined) || "", /tailored quote/);
  }
  assert.match(turnoverScopeError("MOVE599", {...scope,carpetedAreas:"4"}) || "", /tailored quote/);
  assert.equal(turnoverScopeError("CARPET199", undefined), null);
});

function harness(code: string, fields: Record<string,string> = {}, photoPreflight?: (form:any, options?:any)=>Promise<any>) {
  const inputNames = [...page.matchAll(/name="([a-z_]+)"/g)].map(m=>m[1]);
  const elements = Object.fromEntries(inputNames.map(n=>[n,{value:""}]));
  Object.assign(elements, Object.fromEntries(Object.entries({
    bedrooms:"1", bathrooms:"1", approximate_square_footage:"1000", carpeted_areas:"3",
    property_condition:"Moderate", property_ready:"Yes", scope_extras:"No", move_type:"Move-Out",
    promotion_code:code, ...fields
  }).map(([k,v])=>[k,{value:v}])));
  const button = {textContent:"",disabled:false};
  const status = {textContent:"",hidden:true,style:{}};
  const messages: Record<string,{textContent:string}> = Object.fromEntries(
    ["name","price","deposit"].map(k=>[`[data-move-selected-${k}]`,{textContent:""}]));
  const scopeMessage = {textContent:""};
  const formListeners: Record<string,Function>={};
  const documentListeners: Record<string,Function>={};
  const form = {
    elements, dataset:{moveQuoteOnly:"", netlifySubmit:"/"}, action:"/thank-you",
    matches:(sel:string)=>sel.includes("[data-move-promotion-form]"),
    querySelector(sel:string){ if(sel.includes("submit"))return button; if(sel.includes("status"))return status;
      if(sel.includes("promotion_code"))return {value:code,checked:true}; return null; },
    addEventListener(name:string,fn:Function){formListeners[name]=fn;},reportValidity(){return true;}
  };
  const document = {
    querySelector(sel:string){ if(sel==="[data-move-promotion-form]")return form; if(sel.includes("general-deposit.js"))return true;
      if(sel==="[data-move-scope-status]")return scopeMessage; return null; },
    querySelectorAll(sel:string){return messages[sel]?[messages[sel]]:[];},
    addEventListener(name:string,fn:Function){documentListeners[name]=fn;}
  };
  const location = {search:`?code=${code}&utm_source=square&utm_campaign=square_legacy_commercial`,assign(){}};
  const requests:any[]=[];
  const sessionStorage={getItem(){return null;},setItem(){},removeItem(){}};
  const window={location,sessionStorage,DCAPropertyPhotos: photoPreflight?{prepare:photoPreflight}:undefined,crypto:{randomUUID:()=> "0123456789abcdef0123456789abcdef"},DCA_PRICING:{}};
  const context:any={window,document,location,sessionStorage,URLSearchParams,Intl,FormData:class { forEach(fn:Function){ for(const [k,v] of Object.entries(elements))fn((v as any).value,k); } },RadioNodeList:class{},fetch(url:string,payload:unknown){
    requests.push({url,payload}); return Promise.resolve({ok:true,json:async()=>({paymentUrl:"/test",serverPriced:true})});
  }};
  runInNewContext(catalog,context);
  runInNewContext(site,context);
  runInNewContext(depositScript,context);
  return {form,button,messages,scopeMessage,requests,formListeners,documentListeners};
}

test("dedicated branded entry page shows the updated total and 20 percent deposit, and sends scope and attribution to checkout", async () => {
  for (const [code,total,deposit] of [["MOVE249","$349.00","$69.80"],["MOVE399","$549.00","$109.80"],["MOVE599","$799.00","$159.80"]]) {
    const x=harness(code);
    assert.equal(x.messages["[data-move-selected-price]"].textContent,total);
    assert.equal(x.messages["[data-move-selected-deposit]"].textContent,deposit);
    assert.equal(x.button.textContent,"Continue to secure deposit");
    assert.equal(x.form.dataset.moveQuoteOnly,"false");
    x.documentListeners.submit({target:x.form,preventDefault(){},stopImmediatePropagation(){}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(x.requests.length,1);
    assert.equal(x.requests[0].url,"/api/web-booking-deposit");
    const body=JSON.parse(x.requests[0].payload.body);
    assert.equal(body.promotionCode,code);
    assert.equal(body.attribution.utm_source,"square");
    assert.equal(turnoverScopeError(code,body.moveScope),null);
  }
});

test("a larger, heavy or incomplete entry stays in the existing quote form rather than calling the payment API", () => {
  for(const changes of [{bedrooms:"2"},{approximate_square_footage:"1500"},{property_condition:"Heavy"},{scope_extras:"Yes"},{property_ready:"No"},{carpeted_areas:"4"}]) {
    const x=harness("MOVE599",changes);
    assert.equal(x.form.dataset.moveQuoteOnly,"true");
    assert.match(x.form.elements.estimate_breakdown.value,/custom quote required before deposit/);
    assert.equal(x.button.textContent,"Request my planning estimate");
    x.documentListeners.submit({target:x.form,preventDefault(){assert.fail("Deposit listener must not intercept quote-only form");}});
    assert.equal(x.requests.length,0);
  }
  assert.match(api,/turnoverScopeError\(promotionCode, body.moveScope\)/);
  assert.match(api,/bookedMove\?\.priceCents \?\? totalCents/);
  assert.match(read("book/review.html"),/name="property_ready"/);
  assert.match(read("book/review.html"),/name="scope_extras"/);
});

test("optional property photos are preflighted before paid turnover checkout with same booking ref", async () => {
  const token="a".repeat(64);const x=harness("MOVE249",{},async (_form,options)=>({token,requestRef:options.bookingRef}));
  x.documentListeners.submit({target:x.form,preventDefault(){},stopImmediatePropagation(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.requests.length,1);
  const body=JSON.parse(x.requests[0].payload.body);
  assert.equal(body.propertyPhotoToken,token);
  assert.equal(body.propertyPhotoRef,body.bookingRef);
  assert.equal(body.attribution.utm_source,"square");
});
test("overscope quote carries the optional uploaded reference but never calls payment checkout", async()=>{
  const token="b".repeat(64), requestRef="quote_0123456789abcdef";
  const x=harness("MOVE599",{bedrooms:"2"},async form=>{
    form.elements.property_photo_token.value=token;form.elements.property_photo_ref.value=requestRef;return {token,requestRef};
  });
  x.documentListeners.submit({target:x.form,preventDefault(){assert.fail("Not a payment checkout")}});
  x.formListeners.submit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(x.requests.length,1);assert.equal(x.requests[0].url,"/");
  const fields=new URLSearchParams(x.requests[0].payload.body);
  assert.equal(fields.get("property_photo_token"),token);assert.equal(fields.get("property_photo_ref"),requestRef);
  assert.match(fields.get("estimate_breakdown")||"",/custom quote required before deposit/);
});
