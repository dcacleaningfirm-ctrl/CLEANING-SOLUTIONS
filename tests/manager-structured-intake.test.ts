import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
const manager = readFileSync(new URL("../manager/manager.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../netlify/functions/manager-api.mts", import.meta.url), "utf8");
const start = manager.indexOf("  function leadIntakeChecklist(");
const end = manager.indexOf("  function leadsTable(", start);
const ctx = vm.createContext({esc: (v: string) => String(v).replace(/&/g, "&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")});
vm.runInContext(manager.slice(start,end), ctx);
function run(l: object) {
  return JSON.parse(vm.runInContext("JSON.stringify(leadIntakeChecklist(" + JSON.stringify(l) + "))",ctx));
}
test("phone-only and generic leads clearly flag missing identity and service", () => {
  const row = {customerName:"(404) 555-0134",phone:"+14045550134",service:"Missed / unanswered call",status:"new",attention:"due"};
  assert.equal(run(row).label,"Follow up now");
  assert.deepEqual(run(row).missing,["Customer name","Requested service","Service city or ZIP"]);
  assert.deepEqual(run({...row,customerName:"Customer",city:"Forest Park",service:"Cleaning inquiry",attention:"waiting"}).missing,["Requested service"]);
});
test("test, closed and scheduled follow-up records cannot appear as new urgent demand", () => {
  assert.equal(run({isTest:true,status:"new",attention:"due"}).label,"Test record");
  assert.equal(run({status:"completed",attention:"due"}).label,"Closed intake");
  assert.equal(run({status:"contacted",attention:"scheduled"}).label,"Follow-up set");
  assert.equal(run({status:"new",customerName:"Verified",service:"Carpet cleaning",city:"Morrow",email:"customer@example.com"}).label,"New inquiry");
});
test("priority order applies globally before pagination and retains legacy newest order", () => {
  const list = api.slice(api.indexOf('if (path === "leads" && method === "GET")'),api.indexOf('if (path === "leads" && method === "POST")'));
  assert.match(list,/if \(!allows\("leads"\)\) return denied/);
  assert.match(list,/when not \(\$\{genuineLeadSql\}\).*then 4/);
  assert.match(list,/orderBy\(asc\(rank\).*\n\s*\.limit\(pageSize\)\n\s*\.offset/);
  assert.match(list,/orderBy\(desc\(leads\.submittedAt\), desc\(leads\.id\)\)/);
});
test("contact suggestion is lead-bound, dual-permission, exact, unique and non-mutating", () => {
  const endpoint = api.slice(api.indexOf("const callerMatch ="),api.indexOf("const leadMatch ="));
  assert.match(endpoint,/!allows\("leads"\) \|\| !allows\("customers"\)/);
  assert.match(endpoint,/officePhone\(request\.phone\)/);
  assert.match(endpoint,/matches\.length !== 1/);
  assert.match(endpoint,/request\.customerId && request\.customerId !== match\.id/);
  assert.doesNotMatch(endpoint,/\.insert\(|\.update\(|\.delete\(|customerId:/);
  assert.match(manager,/Exact phone-number match\. Confirm the caller’s identity; no name, service or booking has been automatically changed/);
});
