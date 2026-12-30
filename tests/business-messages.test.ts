import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { can, navigationFor, CREW_ROLES } from "../lib/manager-session.ts";
import { handleBusinessMessages, readBusinessMessage, type BusinessMessageDependencies, type RecordedMessage } from "../lib/business-messages.ts";
const at = new Date("2026-12-23T18:00:00Z");
const sample = { peerPhone: "4045550142", contactLabel: "Example Vendor", source: "voice_inbound", body: "Can you quote the sample carpet job?", occurredAt: "2026-12-23T13:00:00-05:00", businessOnly:true };
function harness(role = "owner") {
  const rows = new Map<string, RecordedMessage>();
  const account = { id: 17, role, active:true, mustChangePin:false };
  let signedIn = true, reads = 0, writes = 0;
  const deps: BusinessMessageDependencies = {
    session: async () => signedIn ? { employeeId: 17, name:"Sample", role:"owner", exp:9999999999 } : null,
    account: async () => account,
    list: async ({ peerPhone, source, referralSource, offset, limit }) => { reads++; return [...rows.values()].filter(r=>(!peerPhone || peerPhone===r.peerPhone) && (!source || source===r.source) && (!referralSource || referralSource===r.referralSource)).slice(offset,offset+limit); },
    insert: async row => {
      writes++;
      if (rows.has(row.id)) return false;
      rows.set(row.id, {...row, recordedAt:at}); return true;
    },
    now: () => at,
  };
  const req = (method = "GET", value?: unknown, origin = "https://example.test", query = "") => handleBusinessMessages(new Request("https://example.test/api/office-messages" + query, {
    method, headers: {origin, "content-type":"application/json"},
    ...(method === "POST" ? {body:JSON.stringify(value)} : {})
  }), deps);
  return { rows, account, req, signedOut:()=>{signedIn = false}, counters:()=>[reads,writes] };
}
test("owner and explicit Admin only; no manager, specialist, tech, unknown or temporary code access", async () => {
  for (const role of [...CREW_ROLES,"unknown"]) {
    const h = harness(role);
    const allowed = role === "owner" || role === "admin";
    assert.equal(can(role,"business_messages"),allowed);
    assert.equal(navigationFor(role).includes("messages"),allowed);
    assert.equal((await h.req()).status,allowed?200:403);
    assert.equal((await h.req("POST",sample)).status,allowed?201:403);
    assert.deepEqual(h.counters(),allowed?[1,1]:[0,0]);
  }
  const h = harness(); h.account.mustChangePin = true;
  assert.equal((await h.req()).status,403); assert.equal((await h.req("POST",sample)).status,403);
  h.account.mustChangePin = false; h.signedOut();
  assert.equal((await h.req()).status,401); assert.equal((await h.req("POST",sample)).status,401);
  assert.deepEqual(h.counters(),[0,0]);
});
test("opening external reply workflow rechecks active role without reading message data", async () => {
  const h = harness("admin");
  let gate = await h.req("GET",undefined,undefined,"?access=1");
  assert.equal(gate.status,200);
  assert.deepEqual(await gate.json(),{allowed:true});
  h.account.role = "technician";
  gate = await h.req("GET",undefined,undefined,"?access=1");
  assert.equal(gate.status,403);
  assert.deepEqual(h.counters(),[0,0]);
});

test("role revoked with stale owner cookie: no new read/write; inactive account denied", async () => {
  const h = harness();
  assert.equal((await h.req("POST",sample)).status,201);
  const read = await h.req();
  assert.equal(read.status,200);
  assert.match(read.headers.get("cache-control") || "",/no-store/);
  assert.equal((await read.json()).messages.length,1);
  h.account.role = "technician";
  assert.equal((await h.req()).status,403); assert.equal((await h.req("POST",sample)).status,403);
  h.account.role = "admin"; h.account.active = false;
  assert.equal((await h.req()).status,401); assert.equal((await h.req("POST",sample)).status,401);
  assert.deepEqual(h.counters(),[1,1]);
});
test("one message from two inbound sources deduplicates; outbound remains separate", async () => {
  const h = harness();
  assert.equal((await h.req("POST",sample)).status,201);
  const dup = await h.req("POST",{...sample,peerPhone:"(404) 555-0142", source:"forwarded_inbound"});
  assert.deepEqual(await dup.json(),{saved:false,duplicate:true});
  assert.equal((await h.req("POST",{...sample,source:"voice_outbound",recordedBy:1})).status,201);
  const list = await (await h.req("GET",undefined,undefined,"?phone=4045550142")).json();
  assert.equal(list.messages.length,2);
  assert.equal(list.messages[0].recordedBy,17); assert.equal(list.messages[1].recordedBy,17);
  assert.equal(list.messages[1].source,"voice_outbound");
});
test("rejects unconfirmed private content, short codes, known security messages, unsupported sources, future timestamps and cross-origin writes", async () => {
  const h = harness("admin");
  for (const patch of [{businessOnly:false},{peerPhone:"52927"},{peerPhone:"4704853123"},{body:"Your verification code is 123456"},{body:"Do not share this code"},{source:"automatic_sync"},{occurredAt:"2026-12-25T00:00:00Z"}]) {
    assert.equal((await h.req("POST",{...sample,...patch})).status,400,JSON.stringify(patch));
  }
  assert.equal((await h.req("POST",sample,"https://other.example")).status,403);
  assert.equal((await h.req("GET",undefined,undefined,"?page=0")).status,400);
  assert.deepEqual(h.counters(),[0,0]);
});
test("transport and independently confirmed referral are separate; unknown defaults and duplicate cannot overwrite evidence", async () => {
  const h = harness("admin");
  assert.equal((await h.req("POST",sample)).status,201);
  for (const patch of [
    {referralSource:"city_wide"}, {referralSource:"meta",referralEvidence:"campaign_record"}, 
    {referralSource:"website",referralEvidence:"guess",referralConfirmed:true},
    {referralSource:"unknown", referralEvidence:"contact_stated",referralConfirmed:true},
    {referralSource:"bogus", referralEvidence:"contact_stated",referralConfirmed:true}
  ]) assert.equal((await h.req("POST",{...sample,...patch})).status,400);
  const confirmed = {...sample,body:"Synthetic vendor work enquiry",referralSource:"city_wide",referralEvidence:"vendor_record",referralConfirmed:true};
  assert.equal((await h.req("POST",confirmed)).status,201);
  assert.deepEqual(await (await h.req("POST",{...confirmed,source:"forwarded_inbound",referralSource:"meta"})).json(),{saved:false,duplicate:true});
  const get=async (query:string)=>(await (await h.req("GET",undefined,undefined,query)).json()).messages;
  const vendor=await get("?source=voice_inbound&referral=city_wide&phone=4045550142");
  assert.equal(vendor.length,1);
  assert.equal(vendor[0].referralEvidence,"vendor_record");
  assert.equal((await get("?referral=meta")).length,0);
  const unknown=await get("?referral=unknown");
  assert.equal(unknown.length,1); assert.equal(unknown[0].referralEvidence,null);
  assert.equal((await h.req("GET",undefined,undefined,"?referral=bogus")).status,400);
  assert.equal((await h.req("GET",undefined,undefined,"?source=automatic")).status,400);
  h.account.role="technician";
  assert.equal((await h.req("GET",undefined,undefined,"?referral=city_wide")).status,403);
});
test("business-only messages isolated from existing customer routes and rendered as text, never HTML or local cache", () => {
  const get=(f:string)=>readFileSync(new URL("../"+f,import.meta.url),"utf8");
  assert.match(get("netlify/functions/office-messages.mts"), /where\(eq\(employees.id, id\)\)/);
  assert.match(get("netlify/functions/office-messages.mts"), /onConflictDoNothing\(\{ target: businessVoiceMessages\.id \}\)/);
  assert.doesNotMatch(get("netlify/functions/manager-api.mts"),/businessVoiceMessages/);
  const client=get("manager/office-messages.js");
  assert.match(client,/node\.textContent = text/);
  assert.match(client,/root\.replaceChildren\(\)/);
  assert.match(client,/token !== own \|\| !active/);
  assert.doesNotMatch(client,/localStorage|sessionStorage|innerHTML/);
  assert.match(get("manager/manager.js"), /name !== "messages" && window\.DCAOfficeMessages/);
  assert.match(get("manager/index.html"), /data-view="messages" hidden/);
  assert.equal(readBusinessMessage(sample,at).source,"voice_inbound");
});

test("Messages view renders manually recorded source labels and clears private data on sign-out or role switch", async () => {
  const vm = await import("node:vm");
  class Node {
    tagName: string;
    children: Node[] = [];
    textContent = ""; className = ""; style: Record<string, string> = {};
    type = ""; value = ""; checked = false; disabled = false; hidden = false;
    href = ""; rel = ""; target = ""; referrerPolicy = ""; placeholder = "";
    attributes: Record<string,string> = {};
    events: Record<string, (event: unknown)=> unknown> = {};
    constructor(tag: string) { this.tagName = tag; }
    append(...nodes: Node[]) { this.children.push(...nodes); }
    replaceChildren(...nodes: Node[]) { this.children = nodes; }
    get firstChild() { return this.children[0]; }
    addEventListener(type:string, fn:(e:unknown)=>unknown) { this.events[type]=fn; }
    setAttribute(key:string,val:string) { this.attributes[key]=val; }
    allText(): string { return [this.textContent,...this.children.map(c=>c.allText())].join(" "); }
    allNodes(): Node[] { return [this,...this.children.flatMap(c=>c.allNodes())]; }
    focus() {} select() {} scrollIntoView() {}
  }
  const root = new Node("section");
  const window: Record<string,any> = {};
  let requests = 0;
  const paths: string[] = [], copied: string[] = [];
  let resolveResponse: ((r:unknown)=>void)|undefined;
  const context = vm.createContext({
    window, document: { getElementById:()=>root, createElement:(tag:string)=>new Node(tag) },
    Date, Intl, URLSearchParams, AbortController,
    navigator: { clipboard: { writeText: async (v:string) => { copied.push(v); } } },
    fetch: async (path:string) => { paths.push(path); requests++; return new Promise(r=>resolveResponse=r); }
  });
  vm.runInContext(readFileSync(new URL("../manager/office-messages.js", import.meta.url),"utf8"),context);
  const view = window.DCAOfficeMessages;
  const flush = ()=>new Promise<void>(r=>setImmediate(r));
  view.render(false,()=>{}); assert.equal(requests,0); assert.equal(root.children.length,0);
  view.render(true,()=>{});
  assert.equal(requests,1); assert.match(root.allText(),/Manual log only/);
  resolveResponse!({status:200,ok:true,json:async()=>({messages:[{...sample, peerPhone:"+14045550142", body:"Synthetic inbound", source:"forwarded_inbound",referralSource:"city_wide",referralEvidence:"vendor_record"},{...sample, peerPhone:"+14045550142", body:"Synthetic outbound", source:"voice_outbound",referralSource:"unknown",referralEvidence:null}],hasMore:false})});
  await flush();
  assert.match(root.allText(),/Inbound · copied from forwarded notification.*Synthetic inbound/);
  assert.match(root.allText(),/Outbound · checked in Google Voice.*Synthetic outbound/);
  assert.match(root.allText(),/Referral: City Wide · Manually confirmed: Checked vendor request \/ work-order or referral record/);
  assert.match(root.allText(),/Referral: Unknown \/ not confirmed/);
  assert.match(root.allText(),/messages shown \(not bookings or paid jobs\)/);
  const filter = root.allNodes().filter(n=>n.tagName==="form")[1];
  const selects = filter.allNodes().filter(n=>n.tagName==="select");
  selects[0].value="forwarded_inbound"; selects[1].value="city_wide";
  filter.allNodes().find(n=>n.tagName==="input")!.value="4045550142";
  filter.events.submit({preventDefault:()=>{}});
  assert.match(paths[1],/phone=4045550142&source=forwarded_inbound&referral=city_wide/);
  resolveResponse!({status:200,ok:true,json:async()=>({messages:[{...sample,peerPhone:"+14045550142",body:"Synthetic inbound",source:"forwarded_inbound",referralSource:"city_wide",referralEvidence:"vendor_record"},{...sample,peerPhone:"+14045550142",body:"Synthetic outbound",source:"voice_outbound"}],hasMore:false})});
  await flush();
  const prepare = root.allNodes().find(n=>n.textContent==="Reply in Google Voice")!;
  assert.ok(prepare);
  const opening = prepare.events.click({});
  assert.equal(paths[2],"/api/office-messages?access=1");
  assert.doesNotMatch(root.allText(),/Copy reply draft/);
  resolveResponse!({status:200,ok:true,json:async()=>({allowed:true})});
  await opening;
  const link = root.allNodes().find(n=>n.textContent==="Open conversation in Google Voice")!;
  assert.equal(link.href,"https://voice.google.com/u/0/messages?itemId=t.%2B14045550142");
  assert.equal(link.rel,"noopener noreferrer");
  assert.equal(link.target,"_blank");
  assert.equal(link.referrerPolicy,"no-referrer");
  const draft = root.allNodes().find(n=>n.placeholder.includes("Write a reply"))!;
  draft.value = "Synthetic draft, not sent";
  await root.allNodes().find(n=>n.textContent==="Copy reply draft")!.events.click({});
  assert.deepEqual(copied,["Synthetic draft, not sent"]);
  assert.equal(requests,3,"copy must not send or write");
  root.allNodes().find(n=>n.textContent==="File verified sent reply")!.events.click({});
  const filing = root.allNodes().find(n=>n.tagName==="form")!;
  const input = filing.allNodes().filter(n=>n.tagName==="input");
  assert.equal(input.find(n=>n.type==="tel")!.value,"+14045550142");
  assert.equal(input.find(n=>n.type==="datetime-local")!.value,"");
  assert.equal(input.find(n=>n.type==="checkbox")!.checked,false);
  assert.equal(filing.allNodes().find(n=>n.tagName==="textarea")!.value,"");
  assert.equal(filing.allNodes().find(n=>n.tagName==="select")!.value,"voice_outbound");
  assert.equal(requests,3,"manual log preparation must not save or send");
  // The other row's reply cannot be opened after access revocation.
  const other = root.allNodes().filter(n=>n.textContent==="Reply in Google Voice")[1];
  const denied = other.events.click({});
  assert.equal(requests,4);
  resolveResponse!({status:403,ok:false,json:async()=>({error:"Role revoked"})});
  await denied;
  assert.doesNotMatch(root.allText(),/Synthetic inbound|Copy reply draft|Open conversation in Google Voice/);
  view.clear(); assert.equal(root.children.length,0);
  view.render(true,()=>{}); assert.equal(requests,5);
  view.render(false,()=>{}); assert.equal(root.children.length,0);
  resolveResponse!({status:200,ok:true,json:async()=>({messages:[{...sample,body:"Private stale response"}]})});
  await flush();
  assert.equal(root.children.length,0);
});

test("generic vendor message category requires a checked vendor record and company/contact",()=>{
  const vendor={...sample,referralSource:"vendor",referralEvidence:"vendor_record",referralConfirmed:true};
  assert.equal(readBusinessMessage(vendor,at).referralSource,"vendor");
  assert.throws(()=>readBusinessMessage({...vendor,contactLabel:""},at));
  assert.throws(()=>readBusinessMessage({...vendor,referralEvidence:"campaign_record"},at));
});
