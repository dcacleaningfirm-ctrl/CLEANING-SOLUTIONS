import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.includes("/lib/"))
      return next(specifier.slice(0, -3) + ".ts", context);
    if (specifier === "web-push") return {url:"mock:web-push",shortCircuit:true};
    if (specifier === "@netlify/blobs") return {url:"mock:phone-blobs",shortCircuit:true};
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "mock:web-push") return {format:"module",shortCircuit:true,source:`
      export default {
        generateVAPIDKeys: () => ({publicKey:"fake",privateKey:"fake"}),
        sendNotification: async (device, payload) => { globalThis.__phoneSent.push(JSON.parse(payload)); }
      };
    `};
    if (url === "mock:phone-blobs") return {format:"module",shortCircuit:true,source:`
      const data = globalThis.__phoneBlobs;
      export const getStore = () => ({
        get: async key => data.get(key) || null,
        setJSON: async (key,value,options) => {
          if (options?.onlyIfNew && data.has(key)) return {modified:false};
          data.set(key,value);
          return {modified:true};
        },
        delete: async key => { data.delete(key); },
        list: async ({prefix}) => ({blobs: [...data.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))})
      });
    `};
    if (url.endsWith("/lib/manager-session.ts")) return {format:"module",shortCircuit:true,source:'export const isOwner = role => role === "owner";'};
    if (url.endsWith("/db/index.ts")) return {format:"module",shortCircuit:true,source:`
      const rows = globalThis.__phoneRows;
      export const db = {
        select(fields) {
          const result = fields.role ? [{id:1,role:"owner",name:"Owner",email:null}] : rows;
          const q = {from(){return this},where(){return this},limit(){return this},then(ok,bad){return Promise.resolve(result).then(ok,bad)}};
          return q;
        },
        insert(){return {values: async row => rows.push(row)};},
        update(){return {set(){return {where: async () => { rows.length = 0; }}}};}
      };
    `};
    return next(url, context);
  }
});
globalThis.__phoneBlobs = new Map();
globalThis.__phoneRows = [];
globalThis.__phoneSent = [];
const { alertOwnerPhone, isDeviceRegistered, saveDevice, queueOfficeRecordedPaymentAlert } = await import("../lib/owner-push.ts");
const device = { endpoint:"https://web.push.apple.com/device", keys:{ p256dh:"A".repeat(87), auth:"B".repeat(22) } };

test("missing owner phone creates a warning instead of silently skipping an alert", async () => {
  await alertOwnerPhone("New activity","dashboard");
  assert.equal(globalThis.__phoneRows.length,1);
  assert.equal(globalThis.__phoneRows[0].kind,"phone_push");
  assert.match(globalThis.__phoneRows[0].error,/No phone registered/);
  await alertOwnerPhone("New activity","dashboard");
  assert.equal(globalThis.__phoneRows.length,1);
});

test("registration is account and key bound; reconnect resolves missing-device warning", async () => {
  assert.equal(await isDeviceRegistered(device, 1), false);
  await saveDevice(device, 1);
  assert.equal(await isDeviceRegistered(device, 1), true);
  assert.equal(await isDeviceRegistered(device, 2), false);
  assert.equal(await isDeviceRegistered({...device, keys:{...device.keys, auth:"C".repeat(22)}},1), false);
  assert.equal(globalThis.__phoneRows.length, 0);
});

test("manager payment alerts do not hold payment responses and only notify once per Clover charge", async () => {
  await saveDevice(device, 1);
  globalThis.__phoneSent.length = 0;
  const tasks: Promise<void>[] = [];
  const context = {waitUntil: (task: Promise<void>) => { tasks.push(task); }};
  assert.equal(queueOfficeRecordedPaymentAlert(context, 99, "fake-clover-charge"), undefined);
  queueOfficeRecordedPaymentAlert(context, 100, "fake-clover-charge");
  assert.equal(tasks.length, 2);
  assert.equal(globalThis.__phoneSent.length, 0);
  await Promise.all(tasks);
  assert.deepEqual(globalThis.__phoneSent, [{
    body: "A payment was recorded. Open DCA Pro for details.",
    view: "dashboard"
  }]);
  // Two separate manual transactions are not erroneously merged.
  queueOfficeRecordedPaymentAlert(context, 100);
  queueOfficeRecordedPaymentAlert(context, 100);
  await Promise.all(tasks);
  assert.equal(globalThis.__phoneSent.length, 3);
});
