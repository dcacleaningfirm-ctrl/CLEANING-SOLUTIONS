import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

const manager = readFileSync(new URL("../manager/manager.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../netlify/functions/manager-api.mts", import.meta.url), "utf8");
function between(start: string, end: string) {
  const a = manager.indexOf(start);
  const b = manager.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return manager.slice(a, b);
}

test("dashboard keeps lead records in Leads and hides report data for restricted roles", async () => {
  const host = { innerHTML: "", querySelector: () => ({ addEventListener() {} }) };
  const payload = { stats: { jobsToday: 2, activeCrew: 3 }, leadStats: { newToday: 1, followUpsDue: 2 },
    reports: false, byStatus: {}, upcoming: [], recentEvents: [], newLeads: [{customerName:"PRIVATE LEAD"}] };
  const ctx = vm.createContext({
    state: { me: {}, navigation: ["dashboard", "leads"] }, document: {getElementById: () => host, dispatchEvent() {}},
    api: async () => payload, esc: String, Event, stat: (label: string, value: number) => label + "=" + value,
    upcomingTable: () => "", mapCardHtml: () => "", activityFeed: () => "", STATUS_ORDER: [],
    fmtMoney: String,
  });
  vm.runInContext(between("  function renderDashboard() {", "  function stat(") + "\nrenderDashboard();", ctx);
  await Promise.resolve();
  assert.match(host.innerHTML, /Today’s workspace/);
  assert.match(host.innerHTML, /data-goto="leads"/);
  assert.match(host.innerHTML, /data-dashboard-actions/);
  assert.match(host.innerHTML, /<details[^>]*><summary>Pipeline/);
  assert.doesNotMatch(host.innerHTML, /PRIVATE LEAD|data-dashboard-reports|data-goto="book"/);
});

test("Calls mode queries phone leads and ignores a slower old all-leads response", async () => {
  const attrs: Record<string,string> = {};
  const dom: Record<string,any> = {};
  const node = (id: string) => dom[id] ||= {
    hidden:false, isConnected:true, innerHTML:"", textContent:"", value:"",
    classList:{toggle(){}}, setAttribute: (_k: string,v: string) => {attrs[id]=v;},
  };
  const reqs: string[] = [];
  const resolves: Array<(value: any) => void> = [];
  const state = { leadFilters: {source:""}, leadVocab: {} };
  const payload = (value:string) => ({sources:[],statuses:[],leads:[value],page:1,pageSize:50,matchingTotal:120});
  const ctx = vm.createContext({
    state, document:{getElementById:node,querySelectorAll:()=>[]}, esc:String, fillLeadSelect(){}, plainOptions(){}, leadStatusChips(){return "";},
    leadsTable: (rows: string[]) => rows.join(""),
    api: (url: string) => {reqs.push(url);return new Promise(resolve => resolves.push(resolve));},
  });
  vm.runInContext(between("  function syncLeadInbox()", "  function wireLeadFilters()") +
    between("  function leadQuery()", "  function plainOptions("), ctx);
  vm.runInContext("loadLeadList()", ctx);
  state.leadFilters.source = "phone";
  vm.runInContext("loadLeadList(3)", ctx);
  assert.equal(reqs[1], "leads?source=phone&page=3");
  assert.equal(attrs["lf-inbox-calls"], "true");
  assert.equal(node("lead-add").textContent, "Log other call");
  assert.equal(node("lead-voice-add").hidden,false);
  resolves[1]({...payload("LATEST PHONE LEAD"),page:3});
  await Promise.resolve();
  resolves[0](payload("STALE ALL LEAD"));
  await Promise.resolve();
  assert.match(node("lead-list").innerHTML, /LATEST PHONE LEAD.*Page 3 of 3/);
  assert.doesNotMatch(node("lead-list").innerHTML, /STALE ALL LEAD/);
});

test("inbox pagination preserves authorization and latest-first stable ordering", () => {
  const section = api.slice(api.indexOf('if (path === "leads" && method === "GET")'), api.indexOf('if (path === "leads" && method === "POST")'));
  assert.match(section, /if \(!allows\("leads"\)\) return denied/);
  assert.match(section, /\.orderBy\(desc\(leads\.submittedAt\), desc\(leads\.id\)\)\s*\.limit\(pageSize\)\s*\.offset\(\(page - 1\) \* pageSize\)/);
  assert.match(section, /matchingTotal: statusFilter \? byStatus\[status\] \|\| 0 : total/);
});

test("Calls pin persists per authorized account and opens an unfiltered phone inbox", () => {
  const nodes: Record<string, any> = {};
  const node = (id: string) => nodes[id] ||= {
    hidden: true, innerHTML: "", textContent: "",
    setAttribute(_key: string, value: string) { this.pressed = value; },
  };
  const data = new Map<string, string>();
  const state: any = {
    me: { id: "office-1" }, navigation: ["dashboard", "leads"], permissions: ["leads"],
    leadFilters: { q: "old customer", source: "web" },
  };
  const views: string[] = [];
  const ctx = vm.createContext({
    state, document: { getElementById: node },
    localStorage: {
      getItem: (key: string) => data.get(key),
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
    clearTimeout,
    hasPerm: (p: string) => state.permissions.includes(p),
    switchView: (v: string) => views.push(v),
  });
  const run = (script: string) => vm.runInContext(script, ctx);
  run(between("  // A pin is a per-account", "  // ---------- helpers") +
    between("  function emptyLeadFilters()", "  function leadQuery()"));
  run("restoreCallsPin()");
  assert.equal(node("pinned-calls").hidden, true);
  run("toggleCallsPin()");
  assert.equal(node("pinned-calls").hidden, false);
  assert.equal(node("lf-pin-calls").pressed, "true");
  run("restoreCallsPin(); openPinnedCalls()");
  assert.deepEqual(views, ["leads"]);
  assert.equal(state.leadFilters.source, "phone");
  assert.equal(state.leadFilters.q, "");
  state.me = { id: "office-2" };
  run("restoreCallsPin()");
  assert.equal(node("pinned-calls").hidden, true);
  state.me = { id: "office-1", mustChangePin: true };
  run("restoreCallsPin(); openPinnedCalls()");
  assert.equal(node("pinned-calls").hidden, true);
  state.me = { id: "office-1" };
  state.permissions = [];
  run("restoreCallsPin(); toggleCallsPin(); openPinnedCalls()");
  assert.equal(node("lf-pin-calls").hidden, true);
  assert.deepEqual(views, ["leads"]);
  state.permissions = ["leads"];
  run("restoreCallsPin(); toggleCallsPin(); restoreCallsPin()");
  assert.equal(node("pinned-calls").hidden, true);
  assert.equal(data.size, 0);
});

test("Calls pin controls ship in the app shell, without any token or PIN storage", () => {
  const shell = readFileSync(new URL("../manager/index.html", import.meta.url), "utf8");
  assert.match(shell, /id="pinned-calls" hidden>Calls<\/button>/);
  assert.match(manager, /id="lf-pin-calls"/);
  assert.match(manager, /!new URLSearchParams\(location.search\).has\("view"\) && callsPinned/);
  assert.match(between("  // A pin is a per-account", "  // ---------- helpers"), /localStorage\.setItem\(key, "1"\)/);
});

test("active/history/test tabs use explicit server views, preserve filters, and keep calls separate",()=>{
 const controls=between("  function leadFilterHtml()","  function syncLeadInbox()");
 for(const view of ["active","history","test"])assert.match(controls,new RegExp('data-lead-view="'+view+'"'));
 const ctx=vm.createContext({state:{leadFilters:{view:"history",q:"Customer",source:"phone",status:""}},encodeURIComponent});
 vm.runInContext(between("  function leadQuery()","  var latestLeadListRequest"),ctx);
 assert.equal(vm.runInContext("leadQuery()",ctx),"?view=history&q=Customer&source=phone");
 assert.match(api,/view==="active"\?and\(genuineLeadSql,activeStatus\)/);
 assert.match(api,/callView==="test"/);assert.match(manager,/Calls:.*needs review.*history.*tests/);
 assert.match(manager,/view:"active"/);assert.match(manager,/callRequest!==latestCallActivityRequest/);
});
