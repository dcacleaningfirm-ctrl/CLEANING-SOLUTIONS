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
    // All records remain, but the opted-in manager queue separates explicit
    // tests from actionable real inquiries and historical records.
    await pg.exec("insert into leads(id,source,source_ref,status,customer_name) values (101,'phone','fixture-101','lost','Closed fixture'),(102,'phone','fixture-102','completed','Completed fixture'),(103,'phone','fixture-103','new','TEST - DO NOT SCHEDULE'),(104,'phone','fixture-104','lost','TEST — DO NOT SCHEDULE'),(105,'phone','fixture-105','contacted','Testerman')");
    const active=await call("leads?view=active&page=1",99);assert.equal(active.status,200);
    const activeData=await active.json();assert.equal(activeData.matchingTotal,2);assert.deepEqual(activeData.viewCounts,{active:2,history:2,test:2});assert.deepEqual(activeData.leads.map((r:any)=>r.id).sort(),[100,105]);
    const history=await (await call("leads?view=history&page=1",99)).json();assert.deepEqual(history.leads.map((r:any)=>r.id).sort(),[101,102]);
    const tests=await (await call("leads?view=test&page=1",99)).json();assert.deepEqual(tests.leads.map((r:any)=>r.id).sort(),[103,104]);
    const search=await (await call("leads?view=history&q=Closed&page=1",99)).json();assert.equal(search.matchingTotal,1);assert.equal(search.leads[0].id,101);
    const legacy=await (await call("leads?page=1",99)).json();assert.equal(legacy.matchingTotal,6);
    await pg.exec("insert into voice_call_activity(call_sid,caller,review_status) values ('CA' || repeat('b',32),'+14045550102','test'),('CA' || repeat('c',32),'+14045550103','not_inquiry'),('CA' || repeat('d',32),'+14045550104','unreviewed'),('CA' || repeat('e',32),'+14045550105','reviewed')");
    const callsActive=await (await call("call-activity?view=active",99)).json();assert.deepEqual(callsActive.viewCounts,{active:2,history:2,test:1});assert.equal(callsActive.calls.length,2);
    const callsTest=await (await call("call-activity?view=test",99)).json();assert.equal(callsTest.calls.length,1);
    const callsHistory=await (await call("call-activity?view=history",99)).json();assert.equal(callsHistory.calls.length,2);
    assert.equal((await pg.query("select count(*)::int n from leads")).rows[0].n,6);
    assert.equal((await pg.query("select count(*)::int n from voice_call_activity")).rows[0].n,5);
    // Exact existing job and customer independently verified by office. No
    // new leads, bookings, customers, receipts, or notifications may result.
    await pg.exec("insert into customers(id,name,phone) values (200,'Existing fixture','(404) 555-0105')");
    await pg.exec("insert into jobs(id,customer_id,service_type,source,price_cents,status) values (201,200,'Air duct cleaning','phone',62300,'scheduled')");
    const sidLinked="CA"+"e".repeat(32), testSid="CA"+"b".repeat(32), repeatSid="CA"+"f".repeat(32);
    const linkPath="call-activity/"+sidLinked+"/link";
    const evidence={customerName:"Existing fixture",jobId:201,acquisitionSource:"chatgpt",acquisitionEvidenceKind:"caller_stated",acquisitionEvidenceRef:"Caller told office ChatGPT",identityChecked:true,inquiryChecked:true};
    assert.equal((await call(linkPath,98,"POST",evidence)).status,403);
    assert.equal((await call(linkPath,99,"POST",{...evidence,identityChecked:false})).status,400);
    assert.equal((await call(linkPath,99,"POST",{...evidence,acquisitionEvidenceRef:""})).status,400);
    assert.equal((await call(linkPath,99,"POST",{...evidence,customerName:"Wrong fixture"})).status,409);
    assert.equal((await call("call-activity/"+testSid+"/link",99,"POST",evidence)).status,409);
    const confirmed=await call(linkPath,99,"POST",evidence);assert.equal(confirmed.status,200);assert.equal((await confirmed.json()).jobId,201);
    assert.equal((await (await call(linkPath,99,"POST",evidence)).json()).alreadyLinked,true);
    await pg.exec("insert into voice_call_activity(call_sid,caller,review_status) values ('CA'||repeat('f',32),'+14045550105','reviewed')");
    assert.equal((await call("call-activity/"+repeatSid+"/link",99,"POST",evidence)).status,409);
    const filtered=await (await call("call-activity?view=history&source=chatgpt",99)).json();assert.equal(filtered.calls.length,1);assert.equal(filtered.calls[0].jobId,201);assert.equal(filtered.calls[0].leadId,null);assert.equal(filtered.calls[0].acquisition,"ChatGPT");
    await recordCallActivity({callSid:sidLinked,caller:"+14045550105",carrierStatus:"completed",durationSeconds:25,detailTurn:10,details:{service:"Air duct cleaning"}});
    assert.equal((await pg.query("select acquisition_source from voice_call_activity where call_sid=$1",[sidLinked])).rows[0].acquisition_source,"chatgpt");
    assert.equal((await pg.query("select count(*)::int n from leads")).rows[0].n,6);
    assert.equal((await pg.query("select count(*)::int n from customers")).rows[0].n,1);
    assert.equal((await pg.query("select count(*)::int n from jobs")).rows[0].n,1);
    assert.equal((await pg.query("select count(*)::int n from payments")).rows[0].n,0);
    assert.equal((await pg.query("select count(*)::int n from notifications")).rows[0].n,0);
    const orig=(await pg.query("select price_cents,status,source from jobs where id=201")).rows[0];assert.deepEqual(orig,{price_cents:62300,status:"scheduled",source:"phone"});

  }finally{await pg.close();}
});
