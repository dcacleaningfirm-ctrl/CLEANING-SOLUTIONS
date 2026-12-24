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
    list: async ({ peerPhone, offset, limit }) => { reads++; return [...rows.values()].filter(r=>!peerPhone || peerPhone===r.peerPhone).slice(offset,offset+limit); },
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
    type = ""; value = ""; checked = false; disabled = false;
    attributes: Record<string,string> = {};
    events: Record<string, (event: unknown)=> unknown> = {};
    constructor(tag: string) { this.tagName = tag; }
    append(...nodes: Node[]) { this.children.push(...nodes); }
    replaceChildren(...nodes: Node[]) { this.children = nodes; }
    get firstChild() { return this.children[0]; }
    addEventListener(type:string, fn:(e:unknown)=>unknown) { this.events[type]=fn; }
    setAttribute(key:string,val:string) { this.attributes[key]=val; }
    allText(): string { return [this.textContent,...this.children.map(c=>c.allText())].join(" "); }
  }
  const root = new Node("section");
  const window: Record<string,any> = {};
  let requests = 0;
  let resolveResponse: ((r:unknown)=>void)|undefined;
  const context = vm.createContext({
    window, document: { getElementById:()=>root, createElement:(tag:string)=>new Node(tag) },
    Date, Intl, URLSearchParams, AbortController,
    fetch: async () => { requests++; return new Promise(r=>resolveResponse=r); }
  });
  vm.runInContext(readFileSync(new URL("../manager/office-messages.js", import.meta.url),"utf8"),context);
  const view = window.DCAOfficeMessages;
  const flush = ()=>new Promise<void>(r=>setImmediate(r));
  view.render(false,()=>{}); assert.equal(requests,0); assert.equal(root.children.length,0);
  view.render(true,()=>{});
  assert.equal(requests,1); assert.match(root.allText(),/Manual log only/);
  resolveResponse!({status:200,ok:true,json:async()=>({messages:[{...sample, body:"Synthetic inbound", source:"forwarded_inbound"},{...sample, body:"Synthetic outbound", source:"voice_outbound"}],hasMore:false})});
  await flush();
  assert.match(root.allText(),/Inbound · copied from forwarded notification.*Synthetic inbound/);
  assert.match(root.allText(),/Outbound · checked in Google Voice.*Synthetic outbound/);
  view.clear(); assert.equal(root.children.length,0);
  view.render(true,()=>{}); assert.equal(requests,2);
  view.render(false,()=>{}); assert.equal(root.children.length,0);
  resolveResponse!({status:200,ok:true,json:async()=>({messages:[{...sample,body:"Private stale response"}]})});
  await flush();
  assert.equal(root.children.length,0);
});
