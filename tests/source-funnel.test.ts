import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { runInNewContext } from "node:vm";
import { publicEvent, verifiedIncomingCall, isPrimaryFunnelSite } from "../lib/source-funnel.ts";

const js=readFileSync(new URL("../meta-pixel.js",import.meta.url),"utf8");
const PRIMARY={site:{id:"6905ad23-aaa9-4710-af39-cac89636bb92"}};
const domain="https://www.dcacleaningsolutions.com";
const key="a".repeat(64);
const paid={kind:"paid_arrival",key,source:"Google Ads — BBB tagged"};
const tap={...paid,kind:"phone_tap"};

test("source evidence accepts only fixed labels, hashed keys, and browser intent kinds",()=>{
  assert.equal(publicEvent(paid)?.source,paid.source);
  assert.notEqual(publicEvent(paid)?.id,publicEvent(tap)?.id);
  assert.equal(publicEvent({...paid,source:"Google organic tagged"}),null);
  assert.equal(publicEvent({...paid,phone:"555-0100"}),null);
  assert.equal(publicEvent({...paid,key:"raw-ad-id"}),null);
  assert.equal(publicEvent({...paid,kind:"verified_incoming_call"}),null);
  assert.equal(publicEvent({...paid,source:"customer contact"}),null);
  const call=verifiedIncomingCall("CA"+"b".repeat(32),"inbound");
  assert.deepEqual(call,verifiedIncomingCall("CA"+"b".repeat(32),null));
  assert.equal(call?.source,"Twilio incoming — acquisition unknown");
  assert.equal(verifiedIncomingCall("CA"+"b".repeat(32),"outbound"),null);
  assert.equal(verifiedIncomingCall("bad","inbound"),null);
  assert.equal(isPrimaryFunnelSite(PRIMARY),true);
  assert.equal(isPrimaryFunnelSite({site:{id:"secondary"}}),false);
});

async function browser(url:string,storage=new Map<string,string>(),navigator={},trusted=true,referrer=""){
  const posted:any[]=[];
  const clicks:any[]=[];
  const sandbox:any = {
    location:new URL(url), URL, URLSearchParams, TextEncoder, crypto:webcrypto,
    navigator, sessionStorage:{getItem:(k:string)=>storage.get(k)||null,setItem:(k:string,v:string)=>storage.set(k,v)},
    document:{referrer,head:{appendChild(){}},createElement(){return{}},getElementsByTagName(){return[{parentNode:{insertBefore(){}}}]},querySelector(){return null},addEventListener(event:string,fn:any){if(event==="click")clicks.push(fn);}},
    fetch:async (path:string,options:any)=>{assert.equal(path,"/api/source-funnel-event");assert.equal(options.credentials,"omit");assert.equal(options.referrerPolicy,"no-referrer");posted.push(JSON.parse(options.body));return {ok:true};}
  };
  sandbox.window=sandbox;
  runInNewContext(js,sandbox);
  await new Promise(r=>setTimeout(r,30));
  const eve={isTrusted:trusted,target:{closest:()=>({href:"tel:5550100",getAttribute:()=>"tel:5550100"})}};
  for(const cb of clicks){cb(eve);cb(eve);}
  await new Promise(r=>setTimeout(r,30));
  return posted;
}
test("browser tags produce deduped intent/arrivals, preserving source without raw IDs",async()=>{
  const storage=new Map<string,string>();
  const url=domain+"/dryer-vent?utm_source=Google+Ads&utm_campaign=BBB&gclid=private-synthetic-id";
  const posted=await browser(url,storage);
  assert.deepEqual(posted.map(x=>[x.kind,x.source]),[["paid_arrival",paid.source],["phone_tap",paid.source]]);
  assert.match(posted[0].key,/^[0-9a-f]{64}$/);
  assert.equal(posted[0].key,posted[1].key);
  assert.doesNotMatch(JSON.stringify(posted),/private-synthetic-id|5550100/);
  assert.deepEqual(await browser(domain+"/quote",storage),[]);
  assert.deepEqual(await browser(url),posted);
  assert.deepEqual((await browser(domain+"/?fbclid=synthetic-click")).map(x=>x.kind),["phone_tap"]);
  assert.deepEqual((await browser(domain+"/?utm_source=facebook&utm_medium=paid_social")).map(x=>x.kind),["paid_arrival","phone_tap"]);
  assert.deepEqual((await browser(domain+"/contact?utm_source=square&utm_medium=referral&utm_campaign=square_legacy_commercial")).map(x=>[x.kind,x.source]), [["phone_tap","Square turnover referral"]]);
  assert.equal(publicEvent({...paid,source:"Square turnover referral"}),null);
  assert.deepEqual((await browser(domain+"/?utm_source=chatgpt.com")).map(x=>[x.kind,x.source]),[["phone_tap","ChatGPT referral"]]);
  const refStorage=new Map<string,string>();
  assert.deepEqual((await browser(domain+"/air-duct-cleaning",refStorage,{},true,"https://chatgpt.com/c/private-path")).map(x=>[x.kind,x.source]),[["phone_tap","ChatGPT referral"]]);
  assert.equal(JSON.parse(refStorage.get("dca-marketing-attribution")!).utm_source,"chatgpt");
  assert.doesNotMatch(JSON.stringify([...refStorage.values()]),/private-path/);
  assert.deepEqual((await browser(domain+"/",new Map(),{},true,"https://chatgpt.com.attacker.example/c/private-path")).map(x=>[x.kind,x.source]),[["phone_tap","Other or untagged website"]]);
  assert.equal(publicEvent({...paid,source:"ChatGPT referral"}),null);
  assert.deepEqual(await browser(url,new Map(),{globalPrivacyControl:true}),[]);
  assert.deepEqual(await browser(url,new Map(),{doNotTrack:"1"}),[]);
  assert.deepEqual(await browser("https://secondary.netlify.app/?gclid=private-synthetic-id"),[]);
  assert.deepEqual(await browser(domain+"/manager/?gclid=private-synthetic-id"),[]);
  assert.deepEqual((await browser(url,new Map(),{},false)).map(x=>x.kind),["paid_arrival"]);
});

test("public endpoint verifies origin, production project, consent signals and bounded payload before storage",async()=>{
  const executed:any[]=[];
  (globalThis as any).__funnelDb={execute:async(q:any)=>{executed.push(q)}};
  registerHooks({
    resolve(specifier,context,next){return next(specifier.startsWith(".")&&specifier.endsWith(".js")&&/\/(netlify\/functions|lib|db)\//.test(context.parentURL||"")?specifier.slice(0,-3)+".ts":specifier,context)},
    load(url,context,next){if(url.endsWith("/db/index.ts"))return {format:"module",shortCircuit:true,source:"export const db=globalThis.__funnelDb;"};return next(url,context);}
  });
  const {default:handler,config}=await import("../netlify/functions/source-funnel-event.mts");
  const request=(body:any,headers:any={},origin=domain)=>new Request(origin+"/api/source-funnel-event",{method:"POST",headers:{"content-type":"application/json",origin:domain,"sec-fetch-site":"same-origin",...headers},body:JSON.stringify(body)});
  assert.equal(config.rateLimit?.windowLimit,12);
  assert.equal((await handler(request(paid,{origin:"https://other.example"}),PRIMARY as any)).status,403);
  assert.equal((await handler(request(paid),{site:{id:"secondary"}} as any)).status,403);
  assert.equal((await handler(request(paid,{"sec-gpc":"1"}),PRIMARY as any)).status,204);
  assert.equal((await handler(request({...paid,extra:"555-0100"}),PRIMARY as any)).status,400);
  assert.equal((await handler(request({...paid,extra:"x".repeat(520)}),PRIMARY as any)).status,413);
  assert.equal(executed.length,0);
  const resp=await handler(request(paid),PRIMARY as any);
  assert.equal(resp.status,204);
  assert.equal(resp.headers.get("cache-control"),"private, no-store");
  assert.equal(executed.length,1);
});

test("both verified Twilio ingress handlers use same CallSid evidence asynchronously",()=>{
  for(const name of ["voice-incoming","office-iphone"]){
    const src=readFileSync(new URL("../netlify/functions/"+name+".mts",import.meta.url),"utf8");
    assert.ok(src.indexOf("validTwilioSignature(")<src.indexOf("recordSourceFunnelEvent"));
    assert.match(src,/context(?:\?)?\.waitUntil\(Promise\.resolve\(\)\.then/);
    assert.match(src,/verifiedIncomingCall\(/);
    assert.match(src,/isPrimaryFunnelSite\(context\)/);
  }
});
