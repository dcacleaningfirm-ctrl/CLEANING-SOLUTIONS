import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { officeTaskStore } from "../lib/office-task-store.ts";
import { handleOfficeTasks } from "../lib/office-tasks.ts";
import { can, navigationFor } from "../lib/manager-session.ts";
const requestedTime=new Date("2026-12-29T02:00:00Z"); // Atlanta Dec 28
const migration=readFileSync(new URL("../netlify/database/migrations/20261229164814_office_tasks/migration.sql",import.meta.url),"utf8");
const people=[{id:101,name:"James Alston",role:"owner",active:true,mustChangePin:false},{id:102,name:"Shacole Jackson",role:"owner",active:true,mustChangePin:false},{id:103,name:"Example Admin",role:"admin",active:true,mustChangePin:false},{id:104,name:"Tech",role:"technician",active:true,mustChangePin:false},{id:105,name:"Temp",role:"manager",active:true,mustChangePin:true}];
const sample={sourceKey:"checklist:test:staff-a",title:"Private-safe work",details:"Collect authorized quote scope",assigneeId:102,ownerOnly:false,status:"pending",priority:"high",dueDate:"2026-12-27",outcome:""};
const uniquePrivate={...sample,sourceKey:"checklist:test:owner-private",title:"Owner-only finances",details:"Owner private review",assigneeId:101,ownerOnly:true};
const other={...sample,sourceKey:"checklist:test:other",title:"Other person's task",assigneeId:103,dueDate:"2026-12-28"};

// Test the actual Drizzle query/SQL path with in-memory PostgreSQL, not the
// production database. The employee table mirrors the relevant existing fields.
async function harness(PGlite:any,drizzle:any){
  const client=new PGlite();await client.exec(`CREATE TABLE employees(id integer PRIMARY KEY, name text NOT NULL, role text NOT NULL, active boolean NOT NULL, must_change_pin boolean NOT NULL); INSERT INTO employees VALUES (101, 'James Alston', 'owner', true, false),(102,'Shacole Jackson','owner',true,false),(103,'Example Admin','admin',true,false),(104,'Tech','technician',true,false),(105,'Temp','manager',true,true);`);await client.exec(migration);const db=drizzle({client});
  const store=officeTaskStore(db as never);const req=(id:number|null,method="GET",data?:unknown,query="",origin="https://office.example")=>handleOfficeTasks(new Request("https://office.example/api/office-tasks"+query,{method,headers:{origin,"content-type":"application/json"},...(data!==undefined?{body:JSON.stringify(data)}:{})}),{...store,session:async()=>id===null?null:{employeeId:id,name:"stale cookie",role:"owner",exp:9999999999},now:()=>requestedTime});return {req,db,close:()=>client.close()};
}
test("Office Tasks actual migration, import, SQL access isolation, notes, optimistic concurrency, idempotent import",async t=>{
  let PGlite:any,drizzle:any;try{({PGlite}=await import("@electric-sql/pglite"));({drizzle}=await import("drizzle-orm/pglite"));}catch{t.skip("Optional local PostgreSQL fixture: install PGlite in isolated test environment");return;}
  const h=await harness(PGlite,drizzle);t.after(h.close);let response=await h.req(101,"POST",{action:"preview",rows:[sample,uniquePrivate,other]});assert.equal(response.status,200);const p=await response.json();assert.equal(p.new,3);assert.equal((await h.req(101)).headers.get("cache-control"),"private, no-store");
  assert.equal((await h.req(101,"POST",{action:"import",rows:[sample,uniquePrivate,other],confirmed:true,previewToken:"forged"})).status,409);
  response=await h.req(101,"POST",{action:"import",rows:[sample,uniquePrivate,other],confirmed:true,previewToken:p.previewToken});assert.equal(response.status,200);assert.deepEqual(await response.json(),{created:3,existing:0});
  const owner=await (await h.req(101)).json();assert.equal(owner.primary,true);assert.equal(owner.tasks.length,3);assert.equal(owner.summary.open,3);assert.equal(owner.summary.overdue,2);assert.equal(owner.summary.dueToday,1);assert.equal(owner.today,"2026-12-28");
  const staff=await (await h.req(102)).json();assert.equal(staff.primary,false);assert.equal(staff.staff.length,0);assert.equal(staff.tasks.length,1);assert.equal(staff.tasks[0].title,sample.title);assert.deepEqual(staff.summary,{open:1,overdue:1,dueToday:0});
  const admin=await (await h.req(103)).json();assert.deepEqual(admin.tasks.map((t:any)=>t.title),[other.title]);
  for(const id of [102,103,104,105])assert.equal((await h.req(id,"POST",{action:"preview",rows:[sample]})).status,403);
  const secret=owner.tasks.find((r:any)=>r.ownerOnly);assert.equal((await h.req(102,"PATCH",{id:secret.id,version:secret.version,status:"completed",outcome:"bypass"})).status,404);
  assert.equal((await h.req(102,"GET",undefined,"?assignee=103")).status,403);
  assert.equal((await h.req(102,"GET",undefined,"?task="+secret.id)).status,404);
  assert.equal((await (await h.req(102,"GET",undefined,"?task="+staff.tasks[0].id)).json()).tasks[0].id,staff.tasks[0].id);
  assert.equal((await h.req(101,"GET",undefined,"?task=17.2")).status,400);
  for(const link of ["javascript:alert(1)","https://example.org/invoice?token=abc","https://user:password@example.org/"]){assert.equal((await h.req(101,"POST",{action:"create",...Object.fromEntries(Object.entries(sample).filter(([k])=>k!=="sourceKey")),details:"Work link: "+link})).status,400);}

  const row=staff.tasks[0];assert.equal((await h.req(102,"PATCH",{id:row.id,version:row.version,status:"completed",outcome:""})).status,400);
  assert.equal((await h.req(102,"PATCH",{id:row.id,version:row.version,status:"completed",outcome:"done",assigneeId:103})).status,400);
  assert.equal((await h.req(102,"PATCH",{id:row.id,version:row.version,status:"completed",outcome:"Verified outcome, next step none."},"","https://evil.test")).status,403);
  response=await h.req(102,"PATCH",{id:row.id,version:row.version,status:"completed",outcome:"Verified outcome, next step none."});assert.equal(response.status,200);assert.equal((await h.req(102,"PATCH",{id:row.id,version:row.version,status:"waiting",outcome:"stale"})).status,409);
  assert.equal((await (await h.req(102)).json()).tasks.length,0);let completed=(await (await h.req(102,"GET",undefined,"?status=completed")).json()).tasks[0];assert.equal(completed.history.length,1);assert.equal(completed.history[0].by,"Shacole Jackson");assert.equal(completed.history[0].at,requestedTime.toISOString());
  response=await h.req(101,"POST",{action:"import",rows:[sample,uniquePrivate,other],confirmed:true,previewToken:p.previewToken});assert.deepEqual(await response.json(),{created:0,existing:3});completed=(await (await h.req(102,"GET",undefined,"?status=completed")).json()).tasks[0];assert.equal(completed.status,"completed");assert.equal(completed.history[0].note,"Verified outcome, next step none.");
  assert.deepEqual(await (await h.req(102,"GET",undefined,"?summary=1")).json(),{open:0,overdue:0,dueToday:0});
  assert.equal((await h.req(101,"PATCH",{id:secret.id,version:secret.version,ownerOnly:false,assigneeId:102,outcome:"Reassign"})).status,400);
  assert.equal((await h.req(101,"PATCH",{id:secret.id,version:secret.version,assigneeId:102,ownerOnly:true,outcome:"Reassign"})).status,400);
  assert.equal((await h.req(101,"POST",{action:"preview",rows:[sample,sample]})).status,400);
  assert.equal((await h.req(101,"POST",{action:"preview",rows:[{...sample,dueDate:"2026-02-31"}]})).status,400);
  assert.equal((await h.req(101,"POST",{action:"preview",rows:[{...sample,details:"verification code 123"}]})).status,400);
  assert.equal((await h.req(101,"POST",{action:"preview",rows:[{...sample,completed:true}]})).status,400);
  assert.equal((await h.req(101,"POST",{action:"preview",rows:[{...sample,assigneeId:105}]})).status,400);
  assert.equal((await h.req(null)).status,401);assert.equal((await h.req(104)).status,403);assert.equal((await h.req(105)).status,403);
  await h.db.update(schema.employees).set({active:false}).where(eq(schema.employees.id,102));assert.equal((await h.req(102)).status,401);
  await h.db.update(schema.employees).set({role:"admin"}).where(eq(schema.employees.id,101));assert.equal((await (await h.req(101)).json()).primary,false);assert.equal((await (await h.req(101)).json()).tasks.length,0);
  await h.db.delete(schema.officeTaskControl);assert.equal((await h.req(103)).status,503);
});
test("Office Tasks is an additive navigation section; ordinary technicians gain no office permissions",()=>{for(const role of ["owner","admin","manager","management_specialist"])assert.ok(can(role,"office_tasks")&&navigationFor(role).includes("office-tasks"));for(const role of ["technician","field_technician","hvac_tech","mold_remediation_specialist","carpet_air_duct_tech","unknown"])assert.ok(!can(role,"office_tasks")&&!navigationFor(role).includes("office-tasks"));});

test("handler denies forged owner scope, cross-origin writes and unassigned tasks without optional PostgreSQL",async()=>{
  let actor=people[1];let primary=101;let writes=0;
  const rows=[{...uniquePrivate,id:9,createdBy:101,createdAt:requestedTime,updatedAt:requestedTime,history:[],version:1},{...sample,id:10,createdBy:101,createdAt:requestedTime,updatedAt:requestedTime,history:[],version:1}];
  const deps:any={session:async()=>({employeeId:actor.id,name:"stale owner",role:"owner",exp:9999999999}),account:async()=>actor,primaryOwnerId:async()=>primary,list:async()=>rows,get:async(_scope:any,id:number)=>rows.find(r=>r.id===id),eligibleStaff:async()=>people,summary:async()=>({open:1,overdue:1,dueToday:0}),existingKeys:async()=>[],insert:async()=>++writes,update:async()=>{writes++;return true;},now:()=>requestedTime};
  const req=(method="GET",value?:unknown,origin="https://example.test")=>handleOfficeTasks(new Request("https://example.test/api/office-tasks",{method,headers:{origin,"content-type":"application/json"},...(value!==undefined?{body:JSON.stringify(value)}:{})}),deps);
  assert.deepEqual((await (await req()).json()).tasks.map((x:any)=>x.id),[10]);
  const scoped=async(query:string)=>handleOfficeTasks(new Request("https://example.test/api/office-tasks"+query),deps);
  assert.equal((await scoped("?task=9")).status,404);
  assert.deepEqual((await (await scoped("?task=10")).json()).tasks.map((x:any)=>x.id),[10]);
  assert.equal((await scoped("?task=10.1")).status,400);

  assert.equal((await req("POST",{action:"preview",rows:[sample]})).status,403);
  assert.equal((await req("PATCH",{id:9,version:1,status:"completed",outcome:"forged"})).status,404);
  assert.equal((await req("PATCH",{id:10,version:1,status:"completed",outcome:"forged",assigneeId:103})).status,400);
  assert.equal((await req("PATCH",{id:10,version:1,status:"completed",outcome:"cross-site"},"https://other.test")).status,403);
  assert.equal(writes,0);actor=people[0];primary=0;assert.equal((await req()).status,503);
});
