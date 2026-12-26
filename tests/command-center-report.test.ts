import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {stripTypeScriptTypes} from "node:module";

// Exercise the actual proposed handler using a mocked SELECT-only database.
// Never connects to Netlify, DCA Pro, Clover, or a real customer dataset.
const source=readFileSync(new URL("../netlify/functions/command-center-report.mts",import.meta.url),"utf8");
let code=stripTypeScriptTypes(source,{mode:"strip",sourceUrl:"command-center-report.mts"}).replace(/^import .*;\s*$/gm,"");
code=code.replace("export const config","const config").replace("export default async","const handler=async");
const token="x".repeat(43);
const digest=createHash("sha256").update(token).digest("hex");
const leadRows=[{id:1,jobId:null,status:"new",source:"phone",service:"Carpet for sample@example.invalid",nextFollowUpAt:null,lastContactedAt:null,createdAt:new Date("2026-12-25"),customerName:"Synthetic person",customerNotes:"private notes"},{id:2,status:"new",source:"phone",service:"TEST - DO NOT SCHEDULE",customerName:"Simulation",customerNotes:""}];
const jobRows=[{id:9,status:"scheduled",serviceType:"dryer vent private notes 4045551234",scheduledFor:new Date("2026-12-25"),source:"website"}];
let reads=0;
const schema=(fields)=>Object.fromEntries(fields.map(k=>[k,k]));
const leadSchema=schema(["id","jobId","status","source","service","nextFollowUpAt","lastContactedAt","createdAt","customerName","customerNotes"]);
const jobSchema=schema(["id","status","serviceType","scheduledFor","source"]);
const db={select(fields){
  reads++;
  return {from(table){
    const chain={where(){return chain},orderBy(){return chain},async limit(n){
      assert.equal(n,101);
      const expected=table===leadSchema?leadRows:jobRows;
      return expected.map(r=>Object.fromEntries(Object.keys(fields).map(k=>[k,r[k]])));
    }};
    return chain;
  }};
}};
const headerMaker=(secret)=>({env:{get:k=>{assert.equal(k,"COMMAND_CENTER_REPORT_TOKEN_SHA256");return secret}}});
const isTestLead=row=>[row.customerName,row.service,row.customerNotes].filter(Boolean).join(" ").toUpperCase().includes("TEST - DO NOT SCHEDULE");
const fn=new Function("createHash","timingSafeEqual","db","leads","jobs","asc","desc","inArray","isTestLead","LEAD_SOURCE_VALUES","Netlify",code+"\nreturn handler;");
import {timingSafeEqual} from "node:crypto";
const make=secret=>fn(createHash,timingSafeEqual,db,leadSchema,jobSchema,x=>x,x=>x,(a,b)=>[a,b],isTestLead,["phone","website"],headerMaker(secret));
const request=(method="GET",auth)=>new Request("https://example.invalid/api/command-center-report",{method,headers:auth?{authorization:auth}:{}});
test("fails closed when disabled, method invalid, auth missing or token wrong",async()=>{reads=0;assert.equal((await make("")(request(),{})).status,503);assert.equal((await make(digest)(request("POST","Bearer "+token),{})).status,405);assert.equal((await make(digest)(request(),{})).status,401);assert.equal((await make(digest)(request("GET","Bearer "+"z".repeat(43)),{})).status,401);assert.equal(reads,0)});
test("authenticated GET makes only bounded reads and strips private data and test records",async()=>{reads=0;let response=await make(digest)(request("GET","Bearer "+token),{});assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"private, no-store");let payload=await response.json();assert.equal(reads,2);assert.equal(payload.leads.length,1);assert.equal(payload.leads[0].service,"Carpet cleaning");assert.equal(payload.jobs[0].serviceType,"Dryer vent");assert.equal(payload.leads[0].id,1);assert(!("customerName" in payload.leads[0]));assert(!("customerNotes" in payload.leads[0]));assert(!JSON.stringify(payload).includes("sample@example.invalid"));assert(!JSON.stringify(payload).includes("4045551234"))});
