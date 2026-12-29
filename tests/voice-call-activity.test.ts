import assert from "node:assert/strict";
import test from "node:test";
import {createHmac} from "node:crypto";
import {registerHooks} from "node:module";
import {readFileSync,readdirSync} from "node:fs";

const ownerSite={id:"6905ad23-aaa9-4710-af39-cac89636bb92"};
const sid="CA"+"a".repeat(32);
const base={CallSid:sid,From:"+14045550194",Direction:"inbound",CallStatus:"completed",CallDuration:"18"};
const webhook="https://www.dcacleaningsolutions.com/api/voice/status";
const token="synthetic-test-token";
process.env.VOICE_PUBLIC_BASE_URL="https://www.dcacleaningsolutions.com";
process.env.TWILIO_AUTH_TOKEN=token;
process.env.MANAGER_SESSION_SECRET="synthetic-local-isolated-manager-secret-00000000000000000000000000";
let calls=0;
(globalThis as any).__db={execute:async()=>{calls++;}};
registerHooks({resolve(s,c,next){
  if(s.startsWith(".")&&s.endsWith(".js")&&c.parentURL?.startsWith(new URL("../",import.meta.url).href)&&!c.parentURL.includes("/node_modules/"))return next(s.slice(0,-3)+".ts",c);
  return next(s,c);
},load(url,c,next){
  if(url.endsWith("/db/index.ts"))return {format:"module",shortCircuit:true,source:"export const db = new Proxy({}, {get(_t,p){const value=globalThis.__db[p];return typeof value==='function'?value.bind(globalThis.__db):value}});"};
  return next(url,c);
}});
const {parseCallStatus,signedCallIdentity,dialActivity,activityDetails}=await import("../lib/voice-call-activity.ts");
function request(input=base, valid=true){
  const params=new URLSearchParams(input);
  const payload=Array.from(params.keys()).sort().reduce((s,k)=>s+k+params.get(k),webhook);
  const signature=createHmac("sha1",token).update(payload).digest("base64");
  return new Request(webhook,{method:"POST",headers:{"x-twilio-signature":valid?signature:"bad"},body:params.toString()});
}

test("parent signed status parser accepts carrier evidence only; never infers source or identity",()=>{
  assert.deepEqual(parseCallStatus(new URLSearchParams(base)),{callSid:sid,caller:base.From,carrierStatus:"completed",durationSeconds:18});
  assert.equal(parseCallStatus(new URLSearchParams({...base,Direction:"outbound-dial"})),null);
  assert.equal(parseCallStatus(new URLSearchParams({...base,Direction:""})),null);
  assert.equal(parseCallStatus(new URLSearchParams({...base,ParentCallSid:"CA"+"b".repeat(32)})),null);
  assert.equal(parseCallStatus(new URLSearchParams({...base,CallSid:"bad"})),null);
  assert.equal(parseCallStatus(new URLSearchParams({...base,CallStatus:"unknown"})),null);
  assert.deepEqual(signedCallIdentity(new URLSearchParams({...base,From:"anonymous"})),{callSid:sid,caller:"anonymous"});
  assert.deepEqual(dialActivity(new URLSearchParams({...base,DialCallStatus:"no-answer"}),2,"james"),{callSid:sid,caller:base.From,route:"james",dialStatus:"no-answer",dialStage:2});
  const details=activityDetails({customerName:"Caller",service:"duct",zip:"30297",address:"Private address",promotionCode:"DUCT349",callSid:sid,callerPhone:base.From} as any);
  assert.deepEqual(details,{customerName:"Caller",service:"duct",zip:"30297",promotionCode:"DUCT349"});
  const explicit=activityDetails({customerName:"Test Caller",service:"duct",zip:"30297",address:"123 Example Drive",streetAddressCaptured:true,callSid:sid,callerPhone:base.From} as any);
  assert.equal(explicit.address,"123 Example Drive");
});
test("status endpoint rejects bad signatures, other projects and child/outbound calls",async()=>{
  const {default:handler}=await import("../netlify/functions/voice-status.mts");
  assert.equal((await handler(request(base,false),{site:ownerSite} as any)).status,403);
  assert.equal((await handler(request(),{site:{id:"wrong"}} as any)).status,403);
  assert.equal((await handler(request({...base,Direction:"outbound-dial"}),{site:ownerSite} as any)).status,400);
  assert.equal(calls,0);
  assert.equal((await handler(request(),{site:ownerSite} as any)).status,204);
  assert.equal(calls,1);
});
test("signed ingress, transfer and final missed handler log activity without premature lead/customer creation",()=>{
  for(const file of ["voice-incoming","voice-turn","voice-missed-call","voice-missed-call-final"]){
    assert.match(readFileSync("netlify/functions/"+file+".mts","utf8"),/queueCallActivity/);
  }
  const final=readFileSync("netlify/functions/voice-missed-call-final.mts","utf8");
  assert.doesNotMatch(final,/ingestLead|\.insert\(|\.update\(/);
  const api=readFileSync("netlify/functions/manager-api.mts","utf8");
  const route=api.slice(api.indexOf('if (path === "call-activity"'),api.indexOf('if (path === "leads" && method === "GET")'));
  assert.match(route,/if \(!allows\("leads"\)\) return denied/);
  assert.match(route,/l.source='phone' and lower\(l.source_ref\)=lower/);
  assert.doesNotMatch(route,/\.insert\(|ingestLead|createCustomer|sendSms|sendEmail/);
});
test("synthetic Postgres carrier events are idempotent and preserve terminal status, transfer stage, original caller and review",async t=>{
  let PGlite:any;
  try{({PGlite}=await import("@electric-sql/pglite"));}catch{t.skip("Optional local PGlite fixture");return;}
  const {drizzle}=await import("drizzle-orm/pglite");
  const pg=new PGlite();
  try{
    for(const dir of readdirSync("netlify/database/migrations").sort()){
      if(dir.includes("seed_owner"))continue;
      await pg.exec(readFileSync("netlify/database/migrations/"+dir+"/migration.sql","utf8"));
    }
    (globalThis as any).__db=drizzle({client:pg});
    const {recordCallActivity}=await import("../lib/voice-call-activity.ts");
    const event=signedCallIdentity(new URLSearchParams(base))!;
    const {default:statusHandler}=await import("../netlify/functions/voice-status.mts");
    const tasks:Promise<unknown>[]=[];
    const ctx={site:ownerSite,waitUntil:(p:Promise<unknown>)=>tasks.push(p)};
    assert.equal((await statusHandler(request(),ctx as any)).status,204);
    assert.equal((await statusHandler(request(),ctx as any)).status,204);
    await Promise.all(tasks);
    assert.equal((await pg.query("select count(*)::int n from source_funnel_events")).rows[0].n,1);
    assert.equal((await pg.query("select route from voice_call_activity")).rows[0].route,"unknown");
    await recordCallActivity({...event,carrierStatus:"ringing",caller:"+14045550199"});
    await recordCallActivity({...event,route:"james",dialStatus:"no-answer",dialStage:1});
    await recordCallActivity({...event,route:"james",dialStatus:"completed",dialStage:2,detailTurn:2,details:{service:"duct",promotionCode:"DUCT349"}});
    await recordCallActivity({...event,route:"office",dialStatus:"no-answer",dialStage:1,detailTurn:1,details:{service:"carpet"}});
    await pg.exec("update voice_call_activity set review_status='test'");
    await recordCallActivity({...event,carrierStatus:"completed",durationSeconds:18});
    const rows=(await pg.query("select * from voice_call_activity")).rows as any[];
    assert.equal(rows.length,1);assert.equal(rows[0].caller,base.From);assert.equal(rows[0].carrier_status,"completed");assert.equal(rows[0].duration_seconds,18);
    assert.equal(rows[0].route,"james");assert.equal(rows[0].dial_status,"completed");assert.equal(rows[0].review_status,"test");
    assert.deepEqual(rows[0].details,{service:"duct",promotionCode:"DUCT349"});
    assert.equal((await pg.query("select count(*)::int n from leads")).rows[0].n,0);
    assert.equal((await pg.query("select count(*)::int n from customers")).rows[0].n,0);
    // Actual manager handler, real synthetic roles and signed session.
    await pg.exec("insert into employees(id,name,role) values (99,'Fixture owner','owner'),(98,'Fixture technician','technician')");
    const {signSession,sessionCookie}=await import("../lib/manager-session.ts");
    const {default:manager}=await import("../netlify/functions/manager-api.mts");
    const call=async (path:string,id:number,method="GET",body?:object)=> manager(new Request("https://fixture.invalid/api/manager/"+path,{method,headers:{cookie:sessionCookie(await signSession({employeeId:id,name:"Fixture",role:"owner"})).split(";")[0],"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),{} as any);
    assert.equal((await call("call-activity",98)).status,403);
    assert.equal((await call("call-activity/"+sid,98,"PATCH",{reviewStatus:"reviewed"})).status,403);
    const list=await call("call-activity",99);assert.equal(list.status,200);assert.equal((await list.json()).calls[0].leadId,null);
    assert.equal((await call("call-activity/"+sid,99,"PATCH",{reviewStatus:"callback_needed",reviewNote:"Review fixture"})).status,200);
    assert.equal((await pg.query("select review_status from voice_call_activity")).rows[0].review_status,"callback_needed");
    // Existing linked request appears but activity still does not create a second.
    await pg.exec("insert into leads(id,source,source_ref,status,customer_name) values (100,'phone','"+sid+"','new','Synthetic inquiry')");
    const linked=await call("call-activity",99);assert.equal((await linked.json()).calls[0].leadId,100);
    assert.equal((await pg.query("select count(*)::int n from leads")).rows[0].n,1);
  }finally{await pg.close();}
});
