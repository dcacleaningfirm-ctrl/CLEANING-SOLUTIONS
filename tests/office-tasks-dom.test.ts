import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
const js=readFileSync(new URL("../manager/office-tasks.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../manager/index.html",import.meta.url),"utf8");
const css=readFileSync(new URL("../manager/manager.css",import.meta.url),"utf8");
const manager=readFileSync(new URL("../manager/manager.js",import.meta.url),"utf8");
const sw=readFileSync(new URL("../manager/sw.js",import.meta.url),"utf8");
class Node {
  tag:string;children:Node[]=[];textContent="";value="";type="";className="";disabled=false;checked=false;required=false;files:any[]=[];events:Record<string,Function>={};
  constructor(tag:string){this.tag=tag;}
  append(...nodes:Node[]){this.children.push(...nodes);}
  prepend(...nodes:Node[]){this.children.unshift(...nodes);}
  replaceChildren(...nodes:Node[]){this.children=nodes;this.textContent="";}
  addEventListener(type:string,listener:Function){this.events[type]=listener;}
  setAttribute(){}
  find(fn:(x:Node)=>boolean):Node|undefined {if(fn(this))return this;for(const c of this.children){const found=c.find(fn);if(found)return found;}return undefined;}
  allText():string{return this.textContent+" "+this.children.map(c=>c.allText()).join(" ");}
  event(type:string){return this.events[type]?.({preventDefault(){}});}
}
const tick=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
test("real Office Tasks view renders owner import, previews before write, staff checkbox and notes, clears on sign-out",async()=>{
  const host=new Node("section"),nav=new Node("button"),window:any={};let primary=true,rows:any[]=[],calls:any[]=[];
  const data=()=>({primary,employeeId:primary?1:2,staff:primary?[{id:1,name:"Sample Owner",eligible:true},{id:2,name:"Sample Staff",eligible:true}]:[],tasks:rows.filter(r=>primary||r.assigneeId===2&&!r.ownerOnly),page:1,hasMore:false,today:"2026-12-29",summary:{open:rows.length,overdue:rows.filter(r=>r.dueDate&&r.status!=="completed").length,dueToday:0}});
  const fetch=async(path:string,opt:any)=>{let body=opt.body?JSON.parse(opt.body):undefined;calls.push({path,opt:{method:opt.method},body});if(opt.method==="POST"&&body.action==="preview")return Response.json({new:body.rows.length,existing:0,previewToken:"test",rows:body.rows.map((r:any)=>({...r,existing:false}))});if(opt.method==="POST"&&body.action==="import"){rows=body.rows.map((r:any,i:number)=>({...r,id:i+1,version:1,history:[]}));return Response.json({created:rows.length,existing:0});}if(opt.method==="PATCH"){const row=rows.find(r=>r.id===body.id);row.status=body.status;row.history=[{at:"2026-12-29T15:00:00Z",by:"Sample Staff",note:body.outcome}];return Response.json({saved:true});}return Response.json(data());};
  const document={createElement:(tag:string)=>new Node(tag),getElementById:()=>host,querySelector:()=>nav};
  vm.runInContext(js,vm.createContext({window,document,fetch,AbortController,Date,console}));
  window.DCAOfficeTasks.render(true,()=>{});await tick();assert.match(host.allText(),/Import checklist \(owner only\)/);
  const file=host.find(n=>n.tag==="input"&&n.type==="file")!;const fixture=[{sourceKey:"checklist:test:staff",title:"Staff task",details:"Synthetic only",assignee:"Sample Staff",ownerOnly:false,status:"pending",priority:"urgent",dueDate:"2026-12-28"},{sourceKey:"checklist:test:owner",title:"Owner private",details:"Synthetic secret",assignee:"Sample Owner",ownerOnly:true,status:"pending",priority:"normal",dueDate:null}];file.files=[{size:500,text:async()=>JSON.stringify({rows:fixture})}];await file.event("change");assert.match(host.allText(),/2 rows loaded locally/);
  await host.find(n=>n.tag==="button"&&n.textContent==="Preview import")!.event("click");assert.equal(rows.length,0);assert.match(host.allText(),/2 new · 0 existing/);await host.find(n=>n.tag==="button"&&n.textContent==="Confirm import")!.event("click");await tick();assert.equal(rows.length,2);assert.match(host.allText(),/Owner private/);assert.match(nav.textContent,/1 overdue/);
  window.DCAOfficeTasks.signOut();assert.equal(host.children.length,0);assert.equal(nav.textContent,"Office Tasks");primary=false;window.DCAOfficeTasks.render(true,()=>{});await tick();assert.match(host.allText(),/Staff task/);assert.doesNotMatch(host.allText(),/Owner private|Synthetic secret|Import checklist/);
  const box=host.find(n=>n.tag==="input"&&n.type==="checkbox")!;box.checked=true;box.event("change");const note=host.find(n=>n.tag==="textarea")!;note.value="Verified completed outcome";await host.find(n=>n.tag==="form")!.event("submit");await tick();const patch=calls.find(c=>c.opt.method==="PATCH");assert.equal(patch.body.status,"completed");assert.equal(patch.body.outcome,"Verified completed outcome");assert.equal("assigneeId" in patch.body,false);assert.match(host.allText(),/Verified completed outcome/);assert.equal(nav.textContent,"Office Tasks");
});
test("Manager integrates private task screen, cache versions and narrow responsive grid rules",()=>{
  assert.match(html,/data-view="office-tasks" hidden>Office Tasks/);assert.match(html,/id="view-office-tasks"/);assert.match(html,/office-tasks\.js\?v=1/);assert.match(manager,/DCAOfficeTasks\.signOut\(\)/);assert.match(manager,/switchView[\s\S]*name !== "office-tasks"[\s\S]*DCAOfficeTasks\.clear\(\)/);assert.match(sw,/dca-manager-v46-office-tasks-signed-acquisition/);assert.equal((sw.match(/"\/manager\/office-tasks\.js"/g)||[]).length,2);assert.match(css,/grid-template-columns: repeat\(3,minmax\(0,1fr\)\)/);assert.match(css,/\.office-task-controls \{ display: flex; flex-wrap: wrap/);assert.match(css,/min-width: min\(100%,12rem\)/);assert.match(css,/\.office-task-card \{ overflow-wrap: anywhere/);
});
