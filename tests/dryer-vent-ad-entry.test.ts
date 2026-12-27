import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { registerHooks } from "node:module";

registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.includes("/lib/") && specifier.startsWith(".") && specifier.endsWith(".js")) {
    return next(specifier.slice(0, -3) + ".ts", context);
  }
  return next(specifier, context);
}});
const { calculateCheckout } = await import("../lib/checkout-pricing.ts");
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const SITE = read("assets/site.js");
const PRICING = read("data/pricing.js");
const DRAFT_KEY = "dca-booking-draft";
const ATTRIBUTION_KEY = "dca-marketing-attribution";
const ADD_ONS = read("book/add-ons.html");
const CTA = "/book/add-ons?service=dryer-vent";

// Run the complete production booking script against a minimal DOM made from
// the actual add-ons markup. No real web request, payment, or lead is made.
function harness(path: string, storage: Map<string,string> = new Map(), review = false) {
  const location = { href: `https://www.dcacleaningsolutions.com${path}`, get search() { return new URL(this.href).search; } };
  const calls: string[] = [];
  const sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }
  };
  const history = { state: { keep: 1 }, replaceState(state: unknown, _: string, next: string) {
    assert.equal(state, this.state); location.href = next;
  }};
  const controls = review ? [] : Array.from(ADD_ONS.matchAll(/<input type="checkbox" data-treatment="([^"]+)"/g), m => ({ dataset: { treatment: m[1] }, checked: false }));
  const dryer = controls.find(c => c.dataset.treatment === "dryerVent");
  const pet = { value: "" };
  const elements: Record<string,{value:string}> = {};
  if (review) for (const name of ["carpet_rooms","air_vents","armchairs","loveseats","sofas","sectionals","move_packages","selected_add_ons","promotion_code","promotion_name","planning_estimate","estimate_breakdown","pricing_version","promotion_quantity","promotion_quantity_label"]) elements[name] = { value: "" };
  const total = { textContent: "$0.00" };
  const topTotal = { textContent: "$0.00" };
  const price = { textContent: "$175.00" };
  const context = { textContent: "" };
  const selected = { hidden: true };
  const breakDown = { innerHTML: "", children: [] as unknown[], appendChild(child: unknown) { this.children.push(child); } };
  const handlers: Record<string,()=>void> = {};
  const clearHandlers: Record<string,()=>void> = {};
  const form = {
    elements,
    dataset: { next: "/book/review" },
    querySelector(selector: string) { if (review) return null; if (selector.includes("data-treatment='dryerVent'")) return dryer; if (selector === "[data-pet-size]") return pet; return null; },
    querySelectorAll(selector: string) { return selector === "input[type='checkbox'][data-treatment]" ? controls : []; },
    addEventListener(name: string, fn: ()=>void) { handlers[name] = fn; }
  };
  const document = {
    querySelector(selector: string) {
      if (selector === "[data-step-form]") return review ? null : form;
      if (selector === "[data-review-form]") return review ? form : null;
      if (selector === "[data-clear-draft]" && !review) return { addEventListener(name: string, fn: ()=>void) { clearHandlers[name] = fn; } };
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-estimate-total]") return review ? [total] : [total,topTotal];
      if (selector === "[data-estimate-breakdown]") return [breakDown];
      if (selector === "[data-dryer-vent-price]" && !review) return [price];
      if (selector === "[data-dryer-vent-context]" && !review) return [context];
      if (selector === "[data-dryer-vent-selected]" && !review) return [selected];
      return [];
    },
    createElement() { return { textContent: "", className: "", append() {} }; }
  };
  const window = { sessionStorage, history, location: Object.assign(location, { reload() { calls.push("reload"); } }) };
  const vm = { window, document, URL, URLSearchParams, Intl, fetch() { throw new Error("Network request forbidden in this test"); } };
  runInNewContext(PRICING, vm);
  runInNewContext(SITE, vm);
  return { location, storage, dryer, controls, total, topTotal, price, context, selected, handlers, clearHandlers, calls, elements };
}

test("all three dryer-page estimate calls to action use the preselected service route", () => {
  const page = read("dryer-vent-cleaning.html");
  assert.equal((page.match(/href="\/book\/add-ons\?service=dryer-vent"/g) || []).length, 3);
  assert.doesNotMatch(page, /href="\/book\/add-ons"/);
  assert.match(page, /\$175 standalone or \$60 with another cleaning service/);
  assert.match(page, /Standalone total is \$200 including the \$25 environmental fee/);
  assert.match(ADD_ONS, /data-dryer-vent-selected hidden/);
  assert.match(ADD_ONS, /Cleaning only; repairs and parts are not included/);
});

test("fresh campaign entry selects one dryer vent immediately and carries $200 to review", () => {
  const initialAttribution = JSON.stringify({ utm_source: "Google Ads", utm_campaign: "BBB", gclid: "synthetic-click" });
  const storage = new Map([[ATTRIBUTION_KEY, initialAttribution]]);
  const page = harness(`${CTA}&utm_campaign=BBB&gclid=synthetic-click#main`, storage);
  assert.equal(page.dryer?.checked, true);
  assert.deepEqual(JSON.parse(storage.get(DRAFT_KEY)!).treatments, ["dryerVent"]);
  assert.equal(page.total.textContent, "$200.00");
  assert.equal(page.topTotal.textContent, "$200.00");
  assert.equal(page.price.textContent, "$175.00");
  assert.equal(page.selected.hidden, false);
  assert.equal(new URL(page.location.href).searchParams.has("service"), false);
  assert.equal(new URL(page.location.href).searchParams.get("utm_campaign"), "BBB");
  assert.equal(new URL(page.location.href).searchParams.get("gclid"), "synthetic-click");
  assert.equal(new URL(page.location.href).hash, "#main");
  assert.equal(storage.get(ATTRIBUTION_KEY), initialAttribution);
  // Submit in the synthetic DOM only: the actual step handler just saves and navigates.
  (page.handlers.submit as Function)({ preventDefault() {} });
  assert.equal(page.location.href, "/book/review");
  const review = harness("/book/review", storage, true);
  assert.equal(review.total.textContent, "$200.00");
  assert.equal(review.elements.planning_estimate.value, "$200.00");
  const server = calculateCheckout({ orderMode: "general", treatments: JSON.parse(storage.get(DRAFT_KEY)!).treatments });
  assert.equal(server.totalCents, 20000);
  assert.equal(server.depositCents, 4000);
});

test("an existing bundled carpet estimate and customer selections are preserved, dryer rate becomes $60", () => {
  const storage = new Map([[DRAFT_KEY, JSON.stringify({ carpet_rooms: "3", customer_name: "Synthetic", treatments: ["sanitizer", "dryerVent"] })]]);
  const h = harness(CTA, storage);
  const draft = JSON.parse(storage.get(DRAFT_KEY)!);
  assert.equal(draft.carpet_rooms, "3");
  assert.equal(draft.customer_name, "Synthetic");
  assert.deepEqual(draft.treatments, ["sanitizer", "dryerVent"]);
  assert.equal(h.price.textContent, "$60.00");
  assert.equal(h.total.textContent, "$269.74");
  const checkout = calculateCheckout({ orderMode: "general", quantities: { carpet_rooms: draft.carpet_rooms }, treatments: draft.treatments });
  assert.equal(checkout.totalCents, 26974);
});

test("customer can deselect the treatment or clear draft without the reload restoring it", () => {
  const storage = new Map<string,string>();
  const page = harness(CTA, storage);
  assert.ok(page.dryer);
  page.dryer.checked = false;
  page.handlers.change();
  assert.equal(page.selected.hidden, true);
  assert.equal(page.total.textContent, "$0.00");
  const reload = harness("/book/add-ons", storage);
  assert.equal(reload.dryer?.checked, false);
  assert.equal(reload.total.textContent, "$0.00");
  const fresh = harness(CTA, storage);
  fresh.clearHandlers.click();
  assert.equal(storage.has(DRAFT_KEY), false);
  assert.deepEqual(fresh.calls, ["reload"]);
  assert.equal(harness("/book/add-ons", storage).total.textContent, "$0.00");
});

test("ordinary add-ons visits or unrelated service parameters stay unselected", () => {
  for (const path of ["/book/add-ons", "/book/add-ons?service=carpet", "/book/add-ons?utm_source=google"]) {
    const h = harness(path);
    assert.equal(h.dryer?.checked, false);
    assert.equal(h.total.textContent, "$0.00");
    assert.equal(h.selected.hidden, true);
  }
});
