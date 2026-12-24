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
create table leads(id integer primary key,job_id integer,source text,source_ref text,raw jsonb,campaign text,promotion_code text,submitted_at timestamp);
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
    (globalThis as any).__scorecard=drizzle({client:pg});
    registerHooks({
      resolve(specifier,context,next){return next(specifier.startsWith(".")&&specifier.endsWith(".js")&&/\/(netlify\/functions|lib|db)\//.test(context.parentURL||"")?specifier.slice(0,-3)+".ts":specifier,context)},
      load(url,context,next){
        if(url.endsWith("/db/index.ts"))return {format:"module",shortCircuit:true,source:"export const db=globalThis.__scorecard;"};
        if(url.endsWith("/lib/manager-session.ts"))return {format:"module",shortCircuit:true,source:'export const readSessionCookie=async()=>({employeeId:1}); export const can=(role,perm)=>role==="owner";'};
        return next(url,context);
      }
    });
    const {default:handler}=await import("../netlify/functions/source-performance.mts");
    const r=await handler(new Request("https://example.test/api/source-performance"),{} as any);
    assert.equal(r.status,200); const data=await r.json();
    const sum=(rows:any[],key:string)=>rows.reduce((n,row)=>n+row[key],0);
    assert.equal(sum(data.weekly,"completedPaid"),1);
    assert.equal(sum(data.weekly,"confirmedCapturePaid"),1);
    assert.equal(sum(data.weekly,"requests"),5);
    assert.equal(sum(data.sources,"leads"),5);
    assert.equal(sum(data.sources,"revenueCents"),10000);
    assert.equal(data.weekly.find((x:any)=>x.key==="unknown — conflicting attribution").requests,1);
    assert.equal(data.weekly.find((x:any)=>x.key==="unknown — conflicting attribution").completedPaid,0);
  } finally { await pg.close(); }
});
