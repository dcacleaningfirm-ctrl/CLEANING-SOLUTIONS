import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.includes("/lib/"))
      return next(specifier.slice(0, -3) + ".ts", context);
    if (specifier === "@netlify/blobs") return {url:"mock:phone-blobs",shortCircuit:true};
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "mock:phone-blobs") return {format:"module",shortCircuit:true,source:`
      const data = globalThis.__phoneBlobs;
      export const getStore = () => ({
        get: async key => data.get(key) || null,
        setJSON: async (key,value) => { data.set(key,value); },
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
const { alertOwnerPhone, isDeviceRegistered, saveDevice } = await import("../lib/owner-push.ts");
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
