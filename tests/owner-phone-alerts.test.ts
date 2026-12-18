import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { validDevice } from "../lib/owner-push.ts";

test("accept only push service subscriptions with device keys", () => {
  const keys = { p256dh: "A".repeat(87), auth: "B".repeat(22) };
  assert.ok(validDevice({endpoint:"https://web.push.apple.com/device", keys}));
  for (const endpoint of ["http://web.push.apple.com/device","https://web.push.apple.com.other.com/device","https://example.org/device"]) {
    assert.equal(validDevice({endpoint, keys}), false);
  }
});

test("an incoming push displays a phone alert and tapping it opens the app", async () => {
  const handlers = new Map();
  let displayed, opened;
  const self = {
    addEventListener: (name, handler) => handlers.set(name, handler),
    registration: { showNotification: async (title, options) => { displayed = { title, ...options }; } },
    clients: { openWindow: async url => { opened = url; } }
  };
  runInNewContext(readFileSync(new URL("../manager/sw.js", import.meta.url), "utf8"), { self });
  let pending;
  const waitUntil = promise => { pending = promise; };
  handlers.get("push")({data:{json:() => ({body:"Test alert",view:"leads"})}, waitUntil});
  await pending;
  assert.equal(displayed.title,"DCA Pro Manager");
  assert.equal(displayed.body,"Test alert");
  handlers.get("notificationclick")({notification:{...displayed,close(){}},waitUntil});
  await pending;
  assert.equal(opened,"/manager/?view=leads");
});

test("malformed push payload still displays a generic alert", async () => {
  const handlers = new Map();
  let displayed;
  const self = {
    addEventListener: (name, handler) => handlers.set(name, handler),
    registration: { showNotification: async (title, options) => { displayed = {title, ...options}; } }
  };
  runInNewContext(readFileSync(new URL("../manager/sw.js", import.meta.url), "utf8"), { self });
  let pending;
  handlers.get("push")({data: {json() { throw new Error("invalid payload"); }}, waitUntil(p) { pending = p; }});
  await pending;
  assert.equal(displayed.body, "New activity in DCA Pro.");
  assert.equal(displayed.data.view, "dashboard");
});

test("local subscriptions are checked on the server before showing connected", async () => {
  const button = { hidden: false, textContent: "", addEventListener() {} };
  const handlers = new Map();
  const window = { PushManager: {}, Notification: {}, addEventListener(name, handler) { handlers.set(name, handler); } };
  const subscription = { toJSON: () => ({endpoint: "https://web.push.apple.com/device"}) };
  let registered = false;
  const requests: string[] = [];
  const context = {
    document: { getElementById: () => button, addEventListener() {} },
    navigator: { serviceWorker: { getRegistration: async () => ({pushManager: {getSubscription: async () => subscription}}) }},
    window, Notification: { permission: "granted" },
    fetch: async (_url, request) => {
      requests.push(JSON.parse(request.body).action);
      return { ok: true, json: async () => ({registered}) };
    }
  };
  runInNewContext(readFileSync(new URL("../manager/pwa-register.js", import.meta.url), "utf8"), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.textContent, "Phone alerts: reconnect");
  registered = true;
  await handlers.get("load")();
  assert.equal(button.textContent, "Phone alerts: connected");
  assert.deepEqual(requests, ["status", "status"]);
});

test("failed phone push and test records are included in alert warnings", () => {
  const endpoint = readFileSync(new URL("../netlify/functions/lead-alert-failures.mts", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../manager/lead-alert-warnings.js", import.meta.url), "utf8");
  assert.match(endpoint, /\["lead_alert", "phone_push", "phone_push_test"\]/);
  assert.match(endpoint, /inArray\(notifications.kind, alertKinds\)/);
  assert.match(endpoint, /alertKinds.includes\(row.kind\)/);
  assert.match(ui, /Phone alert failed — CHECK DEVICE/);
  assert.match(ui, /first.kind === "phone_push_test"/);
});
