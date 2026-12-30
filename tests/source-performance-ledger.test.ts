import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../netlify/functions/source-performance.mts",import.meta.url),"utf8");
test("source report excludes conflicting receipt identity and uses fresh active report permission",()=>{
  assert.match(source,/count\(distinct job_id\)=1 and count\(distinct customer_id\)=1 and count\(distinct amount_cents\)=1/);
  assert.match(source,/count\(distinct source_key\)=1 then min\(source_key\) else 'unknown — conflicting attribution'/);
  assert.match(source,/account.mustChangePin \|\| !can\(account.role, "reports"\)/);
});
test("scorecard and dashboard share the explicit test-lead exclusion",()=>{
  assert.match(source,/submitted_at >= \${since}.*and \(\${genuineLeadSql}\)/);
  assert.match(source,/lead_rows as \([\s\S]*?and \(\${genuineLeadSql}\)/);
  assert.match(source,/having not bool_or\(\${genuineLeadSql}\)/);
  assert.match(source,/not exists \(select 1 from test_only_jobs t where t.job_id=j.id\)/);
  const manager=readFileSync(new URL("../netlify/functions/manager-api.mts",import.meta.url),"utf8");
  const counters=manager.slice(manager.indexOf("// --- The intake counters"),manager.indexOf("// The counts everyone entitled"));
  assert.equal((counters.match(/genuineLeadSql/g)||[]).length,5);
});
test("synthetic Postgres scorecard counts deduped net jobs and leaves disputed/unknown attribution uncredited",async t=>{
  // PGlite is an optional isolated local test tool, not a production dependency.
  let PGlite:any;
  try { ({PGlite}=await import("@electric-sql/pglite")); } catch { t.skip("Install PGlite in an isolated local test environment for actual Postgres fixture check"); return; }
  const {drizzle}=await import("drizzle-orm/pglite");
  const pg=new PGlite();
  try {
    await pg.exec(`
create table employees(id integer primary key,role text,active boolean,must_change_pin boolean);
create table jobs(id integer primary key,customer_id integer,source text,status text,price_cents integer,created_at timestamp,completed_at timestamp);
create table leads(id integer primary key,job_id integer,source text,source_ref text,raw jsonb,campaign text,promotion_code text,submitted_at timestamp,customer_name text,service text,customer_notes text);
create table payments(id integer primary key,job_id integer,customer_id integer,provider text,provider_ref text,amount_cents integer,status text,note text,created_at timestamp);
insert into employees values(1,'owner',true,false);
insert into jobs values (1,1,'website','completed',10000,now(),now()),(2,2,'website','completed',10000,now(),now()),(3,3,'website','completed',10000,now(),now()),(4,4,'website','completed',10000,now(),now()),(5,5,'website','scheduled',10000,now(),null);
insert into leads values(1,1,'website','first','{"attribution":{"utm_source":"google","utm_campaign":"A"}}',null,null,now()),(2,1,'website','first','{"attribution":{"utm_source":"google","utm_campaign":"A"}}',null,null,now()),(3,2,'website','second','{"attribution":{"utm_source":"google","utm_campaign":"A"}}',null,null,now()),(4,3,'website','third','{"attribution":{"utm_source":"meta"}}',null,null,now()),(5,3,'website','third','{"attribution":{"utm_source":"google"}}',null,null,now()),(6,4,'website','fourth','{"attribution":{"utm_source":"meta"}}',null,null,now()),(7,5,'website','fifth','{"attribution":{"utm_source":"meta"}}',null,null,now());
insert into payments values
(1,1,1,'clover','C1',10000,'paid','Staff card payment verified through Clover. Reference D1',now()),
(2,1,1,'clover','C1',10000,'paid','duplicate record',now()),
(3,2,2,'clover','C2',10000,'paid','Customer paid invoice balance through the secure Clover payment link. Reference D2',now()),
(4,2,2,'clover_refund','refund:C2',-10000,'paid','refund',now()),
(5,3,3,'clover','C3',10000,'paid','Customer paid invoice balance through the secure Clover payment link. Reference D3',now()),
(6,4,4,'clover','C3',10000,'paid','conflicting duplicate',now()),
(7,5,5,'clover_invoice','attempt:unknown',10000,'unknown','unknown',now());
    `);
    await pg.exec(readFileSync(new URL("../netlify/database/migrations/20261227195742_source_funnel_events/migration.sql",import.meta.url),"utf8"));
    await pg.exec(readFileSync(new URL("../netlify/database/migrations/20261229020935_voice_call_activity/migration.sql",import.meta.url),"utf8"));
    await pg.exec(readFileSync(new URL("../netlify/database/migrations/20261229164959_signed_call_acquisition/migration.sql",import.meta.url),"utf8"));
    (globalThis as any).__scorecard=drizzle({client:pg});
    registerHooks({
      resolve(specifier,context,next){return next(specifier.startsWith(".")&&specifier.endsWith(".js")&&/\/(netlify\/functions|lib|db)\//.test(context.parentURL||"")?specifier.slice(0,-3)+".ts":specifier,context)},
      load(url,context,next){
        if(url.endsWith("/db/index.ts"))return {format:"module",shortCircuit:true,source:"export const db=globalThis.__scorecard;"};
        if(url.endsWith("/lib/manager-session.ts"))return {format:"module",shortCircuit:true,source:'export const readSessionCookie=async()=>({employeeId:1}); export const can=(role,perm)=>role==="owner";'};
        return next(url,context);
      }
    });
    const {publicEvent,verifiedIncomingCall,recordSourceFunnelEvent}=await import("../lib/source-funnel.ts");
    const arrival=publicEvent({kind:"paid_arrival",key:"1".repeat(64),source:"Google Ads — BBB tagged"})!;
    const tap=publicEvent({kind:"phone_tap",key:"1".repeat(64),source:"Google Ads — BBB tagged"})!;
    const incoming=verifiedIncomingCall("CA"+"1".repeat(32),"inbound")!;
    for (const event of [arrival,arrival,tap,tap,incoming,incoming]) await recordSourceFunnelEvent(event);
    await pg.exec("insert into source_funnel_events values ('old','paid_arrival','Google Ads — other or unspecified',now()-interval '100 days')");
    await recordSourceFunnelEvent(tap);
    assert.equal((await pg.query("select count(*)::int as n from source_funnel_events")).rows[0].n,3);
    const {default:handler}=await import("../netlify/functions/source-performance.mts");
    const r=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(r.status,200); const data=await r.json();
    const sum=(rows:any[],key:string)=>rows.reduce((n,row)=>n+row[key],0);
    assert.equal(data.funnelEvidence.available,true);
    assert.equal(sum(data.funnelEvidence.weekly,"paidArrivals"),1);
    assert.equal(sum(data.funnelEvidence.weekly,"phoneTaps"),1);
    assert.equal(sum(data.funnelEvidence.weekly,"incomingCalls"),1);
    assert.equal(data.funnelEvidence.weekly.find((x:any)=>x.incomingCalls===1).source,"Twilio incoming — acquisition unknown");
    assert.equal(sum(data.weekly,"completedPaid"),1);
    assert.equal(sum(data.weekly,"confirmedCapturePaid"),1);
    assert.equal(sum(data.weekly,"requests"),5);
    assert.equal(sum(data.sources,"leads"),5);
    assert.equal(sum(data.sources,"revenueCents"),10000);
    assert.equal(data.weekly.find((x:any)=>x.key==="unknown — conflicting attribution").requests,1);
    assert.equal(data.weekly.find((x:any)=>x.key==="unknown — conflicting attribution").completedPaid,0);
    // One actual office-checked inquiry with evidence and a linked paid job;
    // an unknown-source missed inquiry must not become a paid ad conversion.
    await pg.exec(`
      insert into jobs values (6,6,'phone','completed',12000,now(),now());
      insert into payments values (8,6,6,'clover','GV1',12000,'paid','Staff card payment verified through Clover. Reference GV1',now());
      insert into leads values
      (8,6,'phone','gv-office:'||repeat('a',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"bbb","evidenceKind":"caller_stated","evidenceRef":"caller stated BBB"}}',null,null,now()),
      (9,null,'phone','gv-office:'||repeat('b',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"meta","evidenceKind":"unknown"}}',null,null,now());
    `);
    const gvResponse=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(gvResponse.status,200);
    const gv=await gvResponse.json();
    assert.equal(gv.googleVoiceCalls.find((x:any)=>x.source==="bbb").calls,1);
    assert.equal(gv.googleVoiceCalls.find((x:any)=>x.source==="Phone call — ad source unconfirmed").calls,1);
    assert.equal(gv.weekly.find((x:any)=>x.key==="bbb").completedPaid,1);
    assert.equal(gv.weekly.find((x:any)=>x.key==="Phone call — ad source unconfirmed").completedPaid,0);
    assert.equal(sum(gv.weekly,"completedPaid"),2);
    assert.equal(sum(gv.funnelEvidence.weekly,"incomingCalls"),1);
    await pg.exec(`insert into leads values
      (10,null,'website','square-contact','{"utm_source":"square","utm_campaign":"square_legacy_commercial"}','square_legacy_commercial',null,now()),
      (11,null,'website','square-deposit','{"attribution":{"utm_source":"square","utm_campaign":"square_legacy_commercial"}}','square_legacy_commercial',null,now());`);
    const sqResponse=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    const sq=await sqResponse.json();
    assert.equal(sq.weekly.find((x:any)=>x.key==="square").requests,2);
    assert.equal(sq.weekly.find((x:any)=>x.key==="square").completedPaid,0);
    // Keep explicit integration tests available for audit but out of the
    // real lead/booking totals. Also exclude a job attached only to tests,
    // without losing a genuine job which happens to have a test lead linked.
    await pg.exec(`
      insert into jobs values (7,7,'website','completed',5000,now(),now());
      insert into payments values (9,7,7,'clover','TEST1',5000,'paid','Staff card payment verified through Clover. Reference TEST1',now());
      insert into leads values
        (12,null,'other','meta:1741004177378920','{}','Facebook Lead Ads',null,now(),'TEST — DO NOT SCHEDULE — DCA Meta verification','Cleaning inquiry',null),
        (13,null,'website','test-web','{}','test-campaign',null,now(),'Sample person','test - do not schedule',null),
        (14,7,'phone','gv-office:'||repeat('c',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"bbb","evidenceKind":"caller_stated","evidenceRef":"test only"}}','test-campaign',null,now(),'Sample person','Cleaning','TEST — DO NOT SCHEDULE'),
        (15,1,'other','meta:fake-mixed','{}','test-campaign',null,now(),'TEST - DO NOT SCHEDULE','Cleaning',null),
        (16,null,'website','real-test-name','{}','Ordinary cleaning',null,now(),'Testa Family','Carpet cleaning',null);
    `);
    const testResponse=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(testResponse.status,200);
    const testData=await testResponse.json();
    assert.equal(sum(testData.weekly,"requests"),sum(sq.weekly,"requests")+1);
    assert.equal(sum(testData.sources,"leads"),sum(sq.sources,"leads")+1);
    assert.equal(sum(testData.weekly,"completedPaid"),sum(sq.weekly,"completedPaid"));
    assert.equal(sum(testData.weekly,"confirmedCapturePaid"),sum(sq.weekly,"confirmedCapturePaid"));
    assert.equal(sum(testData.sources,"revenueCents"),sum(sq.sources,"revenueCents"));
    assert.deepEqual(testData.googleVoiceCalls,sq.googleVoiceCalls);
    assert.ok(!testData.sources.some((x:any)=>x.key==="Facebook / Instagram Lead Ads"));
    assert.ok(!testData.campaigns.some((x:any)=>x.key==="test-campaign"||x.key==="Facebook Lead Ads"));
    assert.equal(testData.campaigns.find((x:any)=>x.key==="Ordinary cleaning").leads,1);
    assert.equal((await pg.query("select count(*)::int as n from leads where id between 12 and 16")).rows[0].n,5);
    // ChatGPT caller and web evidence converge to a single source. A signed
    // call linked to an existing job is counted without a newly invented lead.
    await pg.exec(`
      insert into jobs values (8,8,'phone','scheduled',62300,now(),null),(9,9,'phone','completed',5000,now(),now());
      insert into payments values(10,9,9,'clover','ChatGptConfirmed',5000,'paid','Staff card payment verified through Clover. Reference CGPT',now());
      insert into voice_call_activity(call_sid,caller,review_status,linked_job_id,acquisition_source,acquisition_evidence_kind,acquisition_evidence_ref) values
        ('CA'||repeat('f',32),'+14045550123','reviewed',8,'chatgpt','caller_stated','caller stated ChatGPT'),
        ('CA'||repeat('e',32),'+14045550124','reviewed',9,'chatgpt','caller_stated','caller stated ChatGPT'),
        ('CA'||repeat('d',32),'+14045550123','unreviewed',null,null,null,null);
      insert into leads values
        (17,null,'website','chatgpt-form','{"utm_source":"chatgpt.com"}',null,null,now(),'Website request',null,null),
        (18,null,'website','chatgpt-deposit','{"attribution":{"utm_source":"chatgpt"}}',null,null,now(),'Website request two',null,null),
        (19,9,'phone','CA'||repeat('e',32),'{"channel":"voice","automatedAssistant":true,"callSid":"CA${'e'.repeat(32)}","callerReportedSource":"ChatGPT"}',null,null,now(),'Voice request',null,null),
        (20,null,'phone','CA'||repeat('b',32),'{"channel":"voice","automatedAssistant":true,"callSid":"CA${'b'.repeat(32)}","callerReportedSource":"ChatGPT"}',null,null,now(),'AI voice request',null,null),
        (21,null,'phone','other','{"callerReportedSource":"ChatGPT"}',null,null,now(),'Unverified transport',null,null);
    `);
    const cgResponse=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(cgResponse.status,200);
    const cg=await cgResponse.json();
    const chatgpt=cg.weekly.find((x:any)=>x.key==="ChatGPT");
    assert.equal(chatgpt.requests,5);assert.equal(chatgpt.bookings,2);assert.equal(chatgpt.deposits,1);assert.equal(chatgpt.completedPaid,1);assert.equal(chatgpt.confirmedCapturePaid,1);
    assert.equal(cg.sources.find((x:any)=>x.key==="ChatGPT").leads,5);
    assert.equal(cg.sources.find((x:any)=>x.key==="ChatGPT").bookings,2);
    assert.equal(cg.sources.find((x:any)=>x.key==="ChatGPT").revenueCents,5000);
    assert.equal((await pg.query("select count(*)::int n from leads where job_id=8")).rows[0].n,0);
    await pg.exec(`insert into leads values
      (22,null,'phone','gv-office:'||repeat('e',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"vendor","evidenceKind":"vendor_record","evidenceRef":"Example PM email 12/30"}}',null,null,now(),'Vendor inquiry',null,null),
      (23,null,'phone','gv-office:'||repeat('f',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"vendor","evidenceKind":"caller_stated","evidenceRef":"Unsupported vendor claim"}}',null,null,now(),'Unverified vendor claim',null,null),
      (24,null,'phone','gv-office:'||repeat('g',64),'{"googleVoiceCall":{"provider":"google_voice_manual","source":"vendor","evidenceKind":"vendor_record","evidenceRef":""}}',null,null,now(),'No record',null,null);`);
    const vendorData=await (await handler(new Request("https://example.test/api/source-performance"),{} as any)).json();
    const vendor=vendorData.sources.find((x:any)=>x.key==="Vendor / property management");
    assert.equal(vendor.leads,1);assert.equal(vendor.bookings,0);assert.equal(vendor.revenueCents,0);
    assert.equal(vendorData.googleVoiceCalls.find((x:any)=>x.source==="Vendor / property management").calls,1);
    await pg.exec("drop table source_funnel_events");
    const legacy=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(legacy.status,200);
    const legacyData=await legacy.json();
    assert.deepEqual(legacyData.funnelEvidence,{available:false,weekly:[]});
    assert.equal(sum(legacyData.weekly,"completedPaid"),3);
  } finally { await pg.close(); }
});
