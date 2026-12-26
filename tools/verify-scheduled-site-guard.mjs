// Local-only smoke test. Every DB/provider workload is replaced by a throwing
// sentinel; this test must never access a live account or send a message.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/package.json");
const { build } = require("esbuild");
const canonical = "6905ad23-aaa9-4710-af39-cac89636bb92";
const secondaries = ["2a85dacb-2cd2-440e-8732-84783a0f0e4c", "cde9b68c-afd6-4983-9d05-fe6a9e138687"];
const schedules = {
  "marketing-dispatch": "* * * * *",
  "ceo-hero-completions": "*/5 * * * *",
  "meta-capi-dispatch": "*/5 * * * *",
  "explee-leads": "*/10 * * * *",
  "revenue-followup": "*/15 * * * *",
  "payment-refund-reconcile": "15,45 * * * *",
};
Object.assign(process.env, {
  CONTEXT: "production", MARKETING_SMS_ENABLED: "true",
  TWILIO_ACCOUNT_SID: "test", TWILIO_AUTH_TOKEN: "test",
  TWILIO_MARKETING_MESSAGING_SERVICE_SID: "test",
  CEO_HERO_MODE: "test", CEO_HERO_TEST_JOB_ID: "1",
  CEO_HERO_START_AT: "2026-01-01", CEO_HERO_SECRET: "test",
  CEO_HERO_WEBHOOK_URL: "https://example.invalid/",
  META_CAPI_ENABLED: "true", META_CAPI_PIXEL_ID: "test",
  META_CAPI_ACCESS_TOKEN: "test", EXPLEE_API_KEY: "test",
});
let accesses = [];
const originalConsoleError = console.error;
console.error = (...args) => {
  if (!args.some(arg => arg instanceof Error && arg.message === "MOCK WORKLOAD REACHED")) originalConsoleError(...args);
};
globalThis.fetch = () => { throw Error("UNEXPECTED NETWORK"); };
globalThis.Netlify = { env: { get: (key) => {
  accesses.push("env:"+key);
  return key === "CLOVER_API_KEY" ? "test" : "sandbox";
}}};
globalThis.__dcaTestTouched = (path) => accesses.push(path);
const names = ["db","jobs","customers","jobEvents","leadEvents","employees","leads","campaignEvents","campaignRecipients","notifications","payments","attributeBookings","drainQueue","startDueCampaigns","queueOfficeRecordedPaymentAlert","alertOfficePhone","alertOfficePayment","reconcileRecentCloverRefunds","money","SHACOLE_NUMBER","normalizePhone","sendSms"];
const plugin = {
  name: "no-live-workload",
  setup(b) {
    b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ namespace:"drizzle-stub",path:"drizzle" }));
    b.onLoad({ filter: /.*/, namespace:"drizzle-stub" }, () => ({
      contents: "export const and=()=>{}, asc=()=>{}, eq=()=>{}, gte=()=>{}, ne=()=>{}, sql=()=>{}, ilike=()=>{}, inArray=()=>{}, desc=()=>{};"
    }));
    b.onResolve({ filter: /^\.\.\/\.\.\/(db\/(index|schema)|lib\/(marketing-store|marketing-dispatch|owner-push|office-payment-alert|clover-refund-reconcile|voice-agent|notify))\.js$/ }, args => ({ namespace:"guard-stub",path:args.path }));
    b.onLoad({ filter: /.*/, namespace:"guard-stub" }, args => ({
      contents: "globalThis.__dcaTestTouched(" + JSON.stringify(args.path) + "); throw new Error('MOCK WORKLOAD REACHED'); " + names.map(n=>"export const "+n+" = null;").join("\n")
    }));
  }
};
for (const [name, cron] of Object.entries(schedules)) {
  const out = await build({ entryPoints:["netlify/functions/"+name+".mts"], bundle:true, platform:"node", format:"esm", write:false, plugins:[plugin], logLevel:"silent" });
  const module = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text+"\n// "+name).toString("base64"));
  assert.equal(module.config.schedule, cron);
  accesses = [];
  for (const id of secondaries) {
    const res = await module.default(new Request("https://example.invalid/", {method:"POST"}), {site:{id}});
    assert.equal(res.status, 204, name);
    assert.equal(accesses.length, 0, name + ": secondary touched workload");
  }
  try { await module.default(new Request("https://example.invalid/", {method:"POST"}), {site:{id:canonical}}); } catch(e) { assert.match(String(e), /MOCK WORKLOAD REACHED/); }
  assert.ok(accesses.some(x=>!x.startsWith("env:")), name + ": canonical workload did not start");
  console.log(name + ": both secondaries skipped before database/provider access; canonical reaches mock; unchanged cron.");
}
