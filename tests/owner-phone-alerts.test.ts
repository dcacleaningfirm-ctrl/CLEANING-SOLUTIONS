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
