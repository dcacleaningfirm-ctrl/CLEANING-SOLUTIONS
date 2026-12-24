import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { build } from "esbuild";
import { readdir, readFile, mkdtemp, symlink, rm } from "node:fs/promises";
import os from "node:os";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
const project=process.cwd(), pg=new PGlite();
const dirs=(await readdir(path.join(project,"netlify/database/migrations"))).sort().filter(x=>!x.includes("seed_owner_super_admin"));
for (const d of dirs) {
 const migration=await readFile(path.join(project,"netlify/database/migrations",d,"migration.sql"),"utf8");
 await pg.exec(migration);
}
globalThis.TEST_DB=drizzle({client:pg});
globalThis.TEST_ALERTS=[];
globalThis.TEST_CHARGES=[];
const secret="synthetic-only-local-manager-session-secret";
process.env.MANAGER_SESSION_SECRET=secret;
globalThis.Netlify={env:{get:key=>({CLOVER_API_KEY:"mock-secret",CLOVER_PUBLIC_KEY:"mock-public",CLOVER_MERCHANT_ID:"mock-merchant",CLOVER_ENVIRONMENT:"sandbox"})[key]||""}};
globalThis.fetch=async(url,opt)=>{
 assert.match(String(url),/^https:\/\/scl-sandbox\.dev\.clover\.com\/v1\/charges$/);
 const body=JSON.parse(opt.body);
 TEST_CHARGES.push(body);
 return Response.json({id:"mock-charge-"+TEST_CHARGES.length,amount:body.amount,currency:body.currency,paid:true,captured:true,status:"succeeded",external_reference_id:body.external_reference_id});
};
const b64=x=>Buffer.from(x).toString("base64url");
const payload=b64(JSON.stringify({employeeId:1,name:"Synthetic employee",role:"owner",exp:Math.floor(Date.now()/1000)+3600}));
const cookie="dca_mgr_session="+payload+"."+crypto.createHmac("sha256",secret).update(payload).digest("base64url");
await pg.exec("insert into employees (id,name,role,active,must_change_pin) values (1,'Synthetic employee','owner',true,false); insert into customers(id,name) values (1,'Synthetic customer'); insert into jobs(id,customer_id,service_type,status,source,price_cents) values (1,1,'Synthetic service','scheduled','manual',10000),(2,1,'Synthetic service','scheduled','manual',10000),(3,1,'Synthetic service','scheduled','manual',10000); select setval('customers_id_seq',1); select setval('jobs_id_seq',3);");
const temp=await mkdtemp(path.join(os.tmpdir(),"dca-staff-fixture-"));
await symlink(path.join(project,"node_modules"),path.join(temp,"node_modules"));
const bundle=path.join(temp,"manager.mjs");
try {
await build({entryPoints:[path.join(project,"netlify/functions/manager-api.mts")],bundle:true,platform:"node",format:"esm",packages:"external",outfile:bundle,plugins:[{name:"synthetic-local-deps",setup(b){
 b.onResolve({filter:/\/db\/index\.js$/},()=>({path:"db",namespace:"mock"}));
 b.onResolve({filter:/\/owner-push\.js$/},()=>({path:"push",namespace:"mock"}));
 b.onResolve({filter:/\/office-payment-alert\.js$/},()=>({path:"office",namespace:"mock"}));
 b.onLoad({filter:/.*/,namespace:"mock"},({path})=>({contents:path==="db"?"export const db = globalThis.TEST_DB;":path==="office"?"export const alertOfficePayment=async()=>true;":"export const alertJobAssignment=async()=>{}; export const queueOwnerActivity=()=>{}; export const queueOfficeRecordedPaymentAlert=(ctx,jobId,chargeId)=>globalThis.TEST_ALERTS.push({jobId,chargeId});",loader:"js"}));
}}]});
const handler=(await import(bundle)).default;
const request=async(route,body)=>{const r=await handler(new Request("https://example.test/api/manager/"+route,{method:"POST",headers:{"cookie":cookie,"content-type":"application/json"},body:JSON.stringify(body)}),{ip:"127.0.0.1"});return {status:r.status,body:await r.json()}};
const pay=(jobId,method,amountCents,key,reference="",extra={})=>request("jobs/"+jobId+"/payments",{method,amountCents,idempotencyKey:key,reference,...extra});
const [a,b]=await Promise.all([pay(1,"cash",10000,"manual_key_0000000001"),pay(1,"cash",10000,"manual_key_0000000002")]);
console.log("Concurrent full balance statuses",a.status,b.status);
assert.deepEqual([a.status,b.status].sort(),[201,409]);
const winner=a.status===201?"manual_key_0000000001":"manual_key_0000000002";
const dupe=await pay(1,"cash",10000,winner);
assert.equal(dupe.status,200);assert.equal(dupe.body.duplicate,true);
assert.equal((await pay(1,"cash",9000,winner)).status,409);
assert.equal((await pay(2,"cash",1000,winner)).status,409);
assert.equal((await pg.query("select count(*)::int as n from payments where job_id=1")).rows[0].n,1);
assert.equal(TEST_ALERTS.length,1);
assert.equal((await pay(2,"cash",2000,"manual_key_0000000003","receipt-a")).status,201);
assert.equal((await pay(2,"cash",2000,"manual_key_0000000004","receipt-a")).status,409);
assert.equal((await pay(2,"cash",2000,"manual_key_0000000005","receipt-b")).status,201);
assert.equal((await pay(2,"cash",7000,"manual_key_0000000006","receipt-c")).status,409);
assert.equal((await pg.query("select coalesce(sum(amount_cents),0)::int as total from payments where job_id=2")).rows[0].total,4000);
const card1=await pay(3,"card",2000,"card_key_0000000000001","receipt-card",{token:"fake-token"});
console.log("Card first status",card1.status,card1.body.error||"ok"); assert.equal(card1.status,201);
const cardRepeat=await pay(3,"card",2000,"card_key_0000000000002","receipt-card",{token:"fake-token"});
assert.equal(cardRepeat.status,409);assert.equal(TEST_CHARGES.length,1);
const sameCard=await pay(3,"card",2000,"card_key_0000000000001","receipt-card",{token:"fake-token"});
assert.equal(sameCard.status,200);assert.equal(sameCard.body.duplicate,true);assert.equal(TEST_CHARGES.length,1);
const custom={token:"synthetic-token",customerName:"Synthetic custom",customerEmail:"sample@example.test",description:"Synthetic order A",amountCents:3000,idempotencyKey:"custom_key_00000000001"};
const customFirst=await request("custom-charges",custom);console.log("Custom first",customFirst.status,customFirst.body.error||"ok");assert.equal(customFirst.status,200);
await pg.exec("update payments set created_at=now()-interval '2 days' where job_id="+Number(customFirst.body.jobId));
const customRepeat=await request("custom-charges",{...custom,idempotencyKey:"custom_key_00000000002",description:"Synthetic ORDER A"});
assert.equal(customRepeat.status,409);assert.equal(TEST_CHARGES.length,2);
const customSame=await request("custom-charges",custom);assert.equal(customSame.status,200);assert.equal(customSame.body.duplicate,true);assert.equal(TEST_CHARGES.length,2);
assert.equal(TEST_ALERTS.length,5);
await pg.exec("delete from payments where job_id=1 and provider='manual'");
assert.equal((await pay(1,"cash",10000,winner)).status,409);
assert.equal(TEST_ALERTS.length,5);
console.log("Synthetic real-handler manual concurrency, same and changed key, duplicate receipt, fresh balance, partial card replay, custom >30m replay, alert counts: passed");

} finally { await pg.close(); await rm(temp,{recursive:true,force:true}); }
