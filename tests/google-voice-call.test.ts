import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isOfficeCall, officePhone, readOfficeCall, readOfficeCallSource, matchesOfficeCustomer } from "../lib/google-voice-call.ts";
const now=new Date("2026-12-27T20:25:00.000Z");
const call={googleVoiceChecked:true,callMode:true,callAt:"2026-12-27T20:13:00.000Z",phone:"(404) 555-0199",googleVoiceSource:"phone"};

test("verified Google Voice inquiry requires actual past call and no inferred acquisition source",()=>{
  const c=readOfficeCall(call,now);
  assert.equal(c.phone,"4045550199");assert.equal(c.raw.source,"phone");assert.equal(c.raw.evidenceKind,"unknown");
  assert.equal(c.raw.provider,"google_voice_manual");assert.ok(isOfficeCall(c.sourceRef));
  for(const b of [{...call,googleVoiceChecked:false},{...call,phone:"Private"},{...call,callAt:"2026-12-27T20:26:00.000Z"},{...call,callAt:"2026-02-30T20:13:00.000Z"}]) assert.throws(()=>readOfficeCall(b,now));
  assert.equal(officePhone("+1 404 555 0199"),"4045550199");
  assert.equal(officePhone("1234045550199"),null);
});
test("source evidence is required and never changes call identity",()=>{
  assert.throws(()=>readOfficeCall({...call,googleVoiceSource:"bbb"},now));
  assert.throws(()=>readOfficeCallSource({googleVoiceSource:"invented",googleVoiceEvidenceKind:"caller_stated",googleVoiceEvidenceRef:"said so"}));
  const b=readOfficeCall({...call,phone:"+1 (404) 555-0199",googleVoiceSource:"bbb",googleVoiceEvidenceKind:"caller_stated",googleVoiceEvidenceRef:"caller stated BBB",callAt:"2026-12-27T20:13:40.000Z"},now);
  assert.equal(b.sourceRef,readOfficeCall(call,now).sourceRef);
  assert.equal(b.raw.source,"bbb");
  assert.equal(readOfficeCallSource({googleVoiceSource:"square",googleVoiceEvidenceKind:"caller_stated",googleVoiceEvidenceRef:"Caller stated Square turnover site"}).source,"square");
  assert.notEqual(b.sourceRef,readOfficeCall({...call,callAt:"2026-12-27T20:14:00.000Z"},now).sourceRef);
  assert.equal(readOfficeCallSource({googleVoiceSource:"phone",googleVoiceEvidenceKind:"caller_stated",googleVoiceEvidenceRef:"unverified"}).evidenceRef,null);
});
test("shared phone is insufficient to link a customer",()=>{
  const customer={name:"Example Person",phone:"4045550199",altPhone:null};
  assert.ok(matchesOfficeCustomer(customer,"  Example   Person  ","404-555-0199"));
  assert.ok(!matchesOfficeCustomer(customer,"Other Person","404-555-0199"));
  assert.ok(!matchesOfficeCustomer(customer,"Example Person","4045550198"));
});
test("manager path uses global call lock, separate intake, existing permissions and no provider conversion",()=>{
  const api=readFileSync(new URL("../netlify/functions/manager-api.mts",import.meta.url),"utf8");
  const code=api.slice(api.indexOf('if (body.googleVoiceChecked === true)'),api.indexOf('const source = String(body.source || "phone").trim();',api.indexOf('if (body.googleVoiceChecked === true)')));
  assert.match(api,/if \(path === "leads" && method === "POST"\) \{\s*if \(!allows\("leads"\)\)/);
  const store=readFileSync(new URL("../lib/google-voice-call-store.ts",import.meta.url),"utf8");
  assert.match(code,/storeOfficeCall/);
  assert.match(store,/pg_advisory_xact_lock/);assert.match(store,/eq\(leads.sourceRef,call.sourceRef\)/);
  assert.match(code,/status:409/);assert.match(store,/matchesOfficeCustomer/);assert.match(store,/linked \|\|/);
  assert.match(store,/source:"phone"/);assert.match(store,/raw:\{googleVoiceCall:call.raw\}/);
  assert.doesNotMatch(code,/ingestLead\(draft\)|sendSms\(|sendEmail\(|capiQueueRows\(/);
  const base=readFileSync(new URL("../lib/lead-intake.ts",import.meta.url),"utf8");
  assert.match(base,/Reserved office call reference/);
  assert.match(api,/if \(isOfficeCall\(lead.sourceRef\) && !customer\)/);
});
test("Calls screen offers separate verified intake and source correction; no live sync claim",()=>{
  const ui=readFileSync(new URL("../manager/manager.js",import.meta.url),"utf8");
  assert.match(ui,/Log verified Voice call/);assert.match(ui,/No automatic Google Voice sync/);
  assert.match(ui,/nl-voice-checked/);assert.match(ui,/cv-voice-confirm/);assert.match(ui,/voice-source/);
  const report=readFileSync(new URL("../manager/source-performance.js",import.meta.url),"utf8");
  assert.match(report,/Office-checked Google Voice inquiries/);assert.match(report,/not automatic sync or ad-platform call conversions/);
});

test("synthetic Postgres intake deduplicates same minute and links only confirmed customer and unlinked phone job",async t=>{
  let PGlite:any;
  try { ({PGlite}=await import("@electric-sql/pglite")); } catch {t.skip("PGlite optional local test");return;}
  const {drizzle}=await import("drizzle-orm/pglite");
  const {registerHooks}=await import("node:module");
  const {readdirSync}=await import("node:fs");
  const pg=new PGlite();
  try{
    const dirs=readdirSync(new URL("../netlify/database/migrations/",import.meta.url)).sort();
    for(const name of dirs){
      if(name.includes("seed_owner")) continue;
      await pg.exec(readFileSync(new URL("../netlify/database/migrations/"+name+"/migration.sql",import.meta.url),"utf8"));
    }
    await pg.exec(`
      insert into employees(id,name,role) values (1,'Test Operator','owner');
      insert into customers(id,name,phone) values(1,'Example Person','4045550199'),(2,'Shared Phone Person','4045550199');
      insert into jobs(id,customer_id,service_type,source,status,created_at) values
      (1,1,'Carpet','phone','completed','2026-12-27T20:16:00Z'),
      (2,2,'Carpet','phone','scheduled','2026-12-27T20:16:00Z'),
      (3,1,'Carpet','website','scheduled','2026-12-27T20:16:00Z');
    `);
    registerHooks({resolve(specifier,context,next){return next(specifier.startsWith(".")&&specifier.endsWith(".js")&&((context.parentURL||"").includes("/lib/")||(context.parentURL||"").includes("/db/"))?specifier.slice(0,-3)+".ts":specifier,context);}});
    const {storeOfficeCall}=await import("../lib/google-voice-call-store.ts");
    const db=drizzle({client:pg}) as any;
    const evidence={...call,googleVoiceSource:"bbb",googleVoiceEvidenceKind:"caller_stated",googleVoiceEvidenceRef:"caller said BBB",customerName:"Example Person"};
    const parsed=readOfficeCall(evidence,now);
    const draft={source:"phone",customerName:"Example Person"};
    const wrong=await storeOfficeCall(db,parsed,draft,evidence,2,2,1);
    assert.ok(wrong.error);
    const wrongJob=await storeOfficeCall(db,parsed,draft,evidence,1,3,1);
    assert.ok(wrongJob.error);
    const linked=await storeOfficeCall(db,parsed,draft,evidence,1,1,1);
    assert.ok(linked.id);
    const duplicate=await storeOfficeCall(db,readOfficeCall({...evidence,googleVoiceSource:"phone"},now),draft,evidence,1,1,1);
    assert.equal(duplicate.duplicate,linked.id);
    const second=readOfficeCall({...call,callAt:"2026-12-27T20:14:00.000Z"},now);
    const alreadyLinked=await storeOfficeCall(db,second,draft,evidence,1,1,1);
    assert.ok(alreadyLinked.error);
    const unlinked=await storeOfficeCall(db,second,draft,evidence,null,null,1);
    assert.ok(unlinked.id);
    const rows=(await pg.query("select customer_id,job_id,source,status,raw from leads order by id")).rows as any[];
    assert.equal(rows.length,2);assert.equal(rows[0].customer_id,1);assert.equal(rows[0].job_id,1);assert.equal(rows[0].status,"completed");
    assert.equal(rows[0].raw.googleVoiceCall.source,"bbb");assert.equal(rows[1].customer_id,null);assert.equal(rows[1].job_id,null);
    assert.equal((await pg.query("select count(*)::int n from customers")).rows[0].n,2);
    assert.equal((await pg.query("select count(*)::int n from jobs")).rows[0].n,3);
    assert.equal((await pg.query("select count(*)::int n from lead_events")).rows[0].n,2);
  } finally {await pg.close();}
});

test("vendor acquisition requires a verified named vendor request and remains separate from ad sources",()=>{
  const vendor={googleVoiceSource:"vendor",googleVoiceEvidenceKind:"vendor_record",googleVoiceEvidenceRef:"Example Property Manager — direct work order 42"};
  assert.deepEqual(readOfficeCallSource(vendor),{source:"vendor",evidenceKind:"vendor_record",evidenceRef:vendor.googleVoiceEvidenceRef});
  assert.equal(readOfficeCall({...call,...vendor},now).sourceRef,readOfficeCall(call,now).sourceRef);
  for(const bad of [{...vendor,googleVoiceEvidenceRef:""},{...vendor,googleVoiceEvidenceKind:"caller_stated"},{...vendor,googleVoiceSource:"bbb"},{...vendor,googleVoiceSource:"phone"}])assert.throws(()=>readOfficeCallSource(bad));
  const ui=readFileSync(new URL("../manager/manager.js",import.meta.url),"utf8");
  assert.match(ui,/Vendor \/ property management/);assert.match(ui,/Verified vendor request \/ work-order record/);
});
